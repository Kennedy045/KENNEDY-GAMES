# TRIX-MD-GAMES

Portal de entrada das partidas multiplayer geradas pela TRIX-MD. A página inicial é uma tela institucional; ela não lista jogos, não cria salas e não permite iniciar partidas por conta própria.

## Fluxo esperado

1. Um membro solicita um jogo no grupo do WhatsApp usando o comando configurado na TRIX-MD.
2. A TRIX-MD chama `POST /api/rooms` com o cabeçalho `x-bot-key` e o `groupId` do grupo.
3. O portal cria uma sala e devolve uma URL exclusiva `/jogo/:token`.
4. A TRIX-MD envia esse link ao grupo. Os dois participantes entram pelo link.
5. Sem token de sala válido, a interface da partida não é entregue.

A rota `/game.html` direta é bloqueada. O site público não tem botão para criar partida.

## Configuração

Requer Node.js 20 ou superior.

```bash
npm install
cp .env.example .env
npm start
```

Configure `.env` com:

- `PORT`: porta HTTP (padrão 3000)
- `PUBLIC_BASE_URL`: URL pública do portal
- `BOT_API_KEY`: segredo compartilhado com a TRIX-MD
- `BOT_WEBHOOK_URL`: endpoint da TRIX-MD que recebe o resultado final
- `BOT_WEBHOOK_SECRET`: segredo opcional do webhook de resultado
- `ROOM_TTL_MINUTES`: validade do link de partida

## Segurança e limites atuais

- Apenas chamadas autenticadas pela chave do bot podem gerar salas.
- Tokens de sala são aleatórios e não são enumeráveis de forma prática.
- O servidor valida turno, jogada, vitória e empate.
- As salas ficam em memória; reiniciar o processo encerra as partidas ativas. Para produção com múltiplas instâncias, será necessário armazenamento compartilhado.
- O endpoint de webhook precisa ser implementado/configurado na TRIX-MD para enviar o resultado ao grupo.
