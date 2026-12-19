require("dotenv").config();

const express = require("express");
const http = require("http");
const crypto = require("crypto");
const helmet = require("helmet");
const path = require("path");
const { Server } = require("socket.io");
const sharp = require("sharp");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: process.env.PUBLIC_BASE_URL || true, methods: ["GET", "POST"] }
});

const PORT = Number(process.env.PORT || 3000);
const BASE_URL = (process.env.PUBLIC_BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const ROOM_TTL = Math.max(5, Number(process.env.ROOM_TTL_MINUTES || 30)) * 60 * 1000;
const rooms = new Map();

app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "2mb" }));
// A tela do jogo não pode ser aberta pelo catálogo nem por URL direta.
// Somente /jogo/:token, validado abaixo, entrega a interface da partida.
app.get("/game.html", (_req, res) => res.status(404).send("Partida não encontrada. Gere um link pela TRIX-MD."));
app.use(express.static(path.join(__dirname, "public"), { index: "index.html" }));

function secureEqual(a, b) {
  if (!a || !b) return false;
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb);
}
function requireBot(req, res, next) {
  const supplied = req.get("x-bot-key");
  if (!secureEqual(supplied, process.env.BOT_API_KEY)) {
    return res.status(401).json({ error: "unauthorized" });
  }
  next();
}
function publicRoom(room) {
  return {
    id: room.id,
    status: room.status,
    players: room.players.length,
    board: room.board,
    turn: room.turn,
    winner: room.winner,
    winningLine: room.winningLine
  };
}
function makeRoom(groupId) {
  const id = crypto.randomBytes(5).toString("hex").toUpperCase();
  const token = crypto.randomBytes(24).toString("base64url");
  const room = {
    id, token, groupId: String(groupId), players: [], board: Array(9).fill(null),
    turn: "X", status: "waiting", winner: null, winningLine: null,
    createdAt: Date.now(), finishedAt: null, webhookSent: false
  };
  rooms.set(token, room);
  return room;
}
function checkWin(board) {
  const lines = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
  for (const line of lines) {
    const [a,b,c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return { winner: board[a], line };
  }
  return null;
}
function emitState(room) {
  io.to(room.token).emit("state", publicRoom(room));
}
async function makeBoardPng(room) {
  const cells = room.board.map((v, i) => {
    const x = 70 + (i % 3) * 120;
    const y = 100 + Math.floor(i / 3) * 120;
    const mark = v === "X"
      ? `<path d="M${x-25} ${y-25} L${x+25} ${y+25} M${x+25} ${y-25} L${x-25} ${y+25}" stroke="#9B6CFF" stroke-width="12" stroke-linecap="round"/>`
      : v === "O"
        ? `<circle cx="${x}" cy="${y}" r="29" fill="none" stroke="#20C8FF" stroke-width="12"/>`
        : "";
    return mark;
  }).join("");
  const grid = `<path d="M130 55 V415 M250 55 V415 M10 175 H370 M10 295 H370" stroke="#514078" stroke-width="5" stroke-linecap="round"/>`;
  const status = room.winner === "draw" ? "EMPATE" : `VITÓRIA DO ${room.winner}`;
  const svg = `<svg width="390" height="520" viewBox="0 0 390 520" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#090713"/><stop offset="1" stop-color="#111D39"/></linearGradient></defs>
    <rect width="390" height="520" rx="28" fill="url(#bg)"/>
    <text x="195" y="42" fill="#FFFFFF" font-family="Arial" font-size="21" font-weight="700" text-anchor="middle">KENNEDY GAMES</text>
    <rect x="10" y="55" width="370" height="360" rx="18" fill="#141127" stroke="#7751C8" stroke-width="2"/>
    ${grid}${cells}
    <text x="195" y="465" fill="#FFFFFF" font-family="Arial" font-size="25" font-weight="700" text-anchor="middle">${status}</text>
    <text x="195" y="495" fill="#9C91B8" font-family="Arial" font-size="12" text-anchor="middle">KENNEDY DEVS</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
async function notifyBot(room) {
  if (room.webhookSent) return;
  room.webhookSent = true;
  const webhook = process.env.BOT_WEBHOOK_URL;
  if (!webhook) {
    console.warn(`[match ${room.id}] Resultado pronto; BOT_WEBHOOK_URL não configurada.`);
    return;
  }
  try {
    const png = await makeBoardPng(room);
    const payload = {
      matchId: room.id,
      groupId: room.groupId,
      result: room.winner === "draw" ? "draw" : "win",
      winner: room.winner === "draw" ? null : room.winner,
      board: room.board,
      imageBase64: png.toString("base64"),
      imageMimeType: "image/png"
    };
    const headers = { "content-type": "application/json" };
    if (process.env.BOT_WEBHOOK_SECRET) headers["x-games-webhook-secret"] = process.env.BOT_WEBHOOK_SECRET;
    const response = await fetch(webhook, { method: "POST", headers, body: JSON.stringify(payload) });
    if (!response.ok) console.error(`[match ${room.id}] Webhook respondeu HTTP ${response.status}`);
  } catch (err) {
    console.error(`[match ${room.id}] Falha no webhook:`, err.message);
    room.webhookSent = false;
  }
}

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "kennedy-games" }));

// Endpoint privado: chamado pela TRIX-MD quando alguém usa .jogodavelha.
app.post("/api/rooms", requireBot, (req, res) => {
  const groupId = req.body && req.body.groupId;
  if (typeof groupId !== "string" || !groupId.trim() || groupId.length > 180) {
    return res.status(400).json({ error: "groupId obrigatório" });
  }
  const room = makeRoom(groupId.trim());
  return res.status(201).json({
    matchId: room.id,
    url: `${BASE_URL}/jogo/${room.token}`,
    expiresInSeconds: ROOM_TTL / 1000
  });
});

app.get("/jogo/:token", (req, res) => {
  const room = rooms.get(req.params.token);
  if (!room || room.status === "closed" || Date.now() - room.createdAt > ROOM_TTL) {
    return res.status(404).sendFile(path.join(__dirname, "public", "expired.html"));
  }
  res.sendFile(path.join(__dirname, "public", "game.html"));
});

io.on("connection", socket => {
  socket.on("join-room", ({ token, playerName } = {}, callback = () => {}) => {
    const room = rooms.get(token);
    if (!room || room.status === "closed" || Date.now() - room.createdAt > ROOM_TTL) {
      return callback({ ok: false, error: "Essa sala expirou ou foi encerrada." });
    }
    if (room.players.length >= 2) return callback({ ok: false, error: "A sala já está completa." });
    if (room.players.some(p => p.socketId === socket.id)) return callback({ ok: true, state: publicRoom(room) });

    const symbol = room.players.length === 0 ? "X" : "O";
    const safeName = typeof playerName === "string" ? playerName.trim().slice(0, 20) : "";
    room.players.push({ socketId: socket.id, symbol, name: safeName || `Jogador ${symbol}` });
    socket.join(token);
    if (room.players.length === 2) room.status = "playing";
    callback({ ok: true, symbol, state: publicRoom(room), names: room.players.map(p => p.name) });
    emitState(room);
    io.to(token).emit("players", room.players.map(p => ({ symbol: p.symbol, name: p.name })));
  });

  socket.on("move", ({ token, index } = {}, callback = () => {}) => {
    const room = rooms.get(token);
    if (!room || room.status !== "playing") return callback({ ok: false, error: "A partida não está em andamento." });
    const player = room.players.find(p => p.socketId === socket.id);
    if (!player) return callback({ ok: false, error: "Você não pertence a esta sala." });
    if (player.symbol !== room.turn) return callback({ ok: false, error: "Não é sua vez." });
    if (!Number.isInteger(index) || index < 0 || index > 8 || room.board[index] !== null) {
      return callback({ ok: false, error: "Jogada inválida." });
    }
    room.board[index] = player.symbol;
    const win = checkWin(room.board);
    if (win) {
      room.status = "finished"; room.winner = win.winner; room.winningLine = win.line; room.finishedAt = Date.now();
    } else if (room.board.every(Boolean)) {
      room.status = "finished"; room.winner = "draw"; room.finishedAt = Date.now();
    } else {
      room.turn = room.turn === "X" ? "O" : "X";
    }
    callback({ ok: true });
    emitState(room);
    if (room.status === "finished") notifyBot(room);
  });

  socket.on("disconnect", () => {
    for (const room of rooms.values()) {
      const player = room.players.find(p => p.socketId === socket.id);
      if (player && room.status === "waiting") {
        room.players = room.players.filter(p => p.socketId !== socket.id);
        emitState(room);
      }
    }
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [token, room] of rooms) {
    if (now - room.createdAt > ROOM_TTL || (room.status === "finished" && now - room.finishedAt > 2 * 60 * 1000)) {
      room.status = "closed";
      rooms.delete(token);
    }
  }
}, 60 * 1000).unref();

server.listen(PORT, () => console.log(`KENNEDY GAMES rodando na porta ${PORT}`));
