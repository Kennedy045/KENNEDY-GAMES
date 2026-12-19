(() => {
  const token = location.pathname.split("/").pop();
  const socket = io();
  const $ = id => document.getElementById(id);
  let mySymbol = null, currentState = null;
  const joinPanel = $("joinPanel"), arena = $("arena"), boardEl = $("board");
  $("roomCode").textContent = "SALA " + token.slice(0, 6).toUpperCase();

  $("joinBtn").addEventListener("click", () => {
    const name = $("playerName").value.trim().slice(0, 20);
    $("joinError").textContent = "";
    $("joinBtn").disabled = true;
    socket.emit("join-room", { token, playerName: name }, result => {
      $("joinBtn").disabled = false;
      if (!result || !result.ok) { $("joinError").textContent = result?.error || "Não foi possível entrar."; return; }
      mySymbol = result.symbol;
      joinPanel.classList.add("hidden");
      arena.classList.remove("hidden");
      render(result.state);
    });
  });

  function render(state) {
    currentState = state;
    boardEl.innerHTML = "";
    state.board.forEach((value, index) => {
      const cell = document.createElement("button");
      cell.className = "cell" + (value ? " " + value.toLowerCase() : "");
      if (state.winningLine?.includes(index)) cell.classList.add("win");
      cell.type = "button";
      cell.textContent = value || "";
      cell.disabled = state.status !== "playing" || !!value || state.turn !== mySymbol;
      cell.setAttribute("aria-label", value ? `Casa ${index + 1}: ${value}` : `Casa ${index + 1}: vazia`);
      cell.addEventListener("click", () => socket.emit("move", { token, index }, result => {
        if (!result?.ok) $("status").textContent = result?.error || "Jogada não permitida.";
      }));
      boardEl.appendChild(cell);
    });
    $("playerX").classList.toggle("active", state.status === "playing" && state.turn === "X");
    $("playerO").classList.toggle("active", state.status === "playing" && state.turn === "O");
    if (state.status === "waiting") $("status").textContent = state.players === 0 ? "Aguardando jogadores..." : "Você está na sala. Aguardando o adversário...";
    else if (state.status === "playing") $("status").textContent = state.turn === mySymbol ? "SUA VEZ — faça sua jogada." : `VEZ DO JOGADOR ${state.turn}`;
    else if (state.status === "finished") {
      $("status").textContent = state.winner === "draw" ? "EMPATE! Boa partida." : `VITÓRIA DO JOGADOR ${state.winner}!`;
      $("homeBtn").classList.remove("hidden");
    }
  }
  socket.on("state", render);
  socket.on("players", players => {
    const x = players.find(p => p.symbol === "X"), o = players.find(p => p.symbol === "O");
    $("nameX").textContent = x?.name || "Aguardando...";
    $("nameO").textContent = o?.name || "Aguardando...";
  });
  socket.on("connect_error", () => $("joinError").textContent = "Falha de conexão. Atualize a página.");
})();