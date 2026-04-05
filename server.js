// server.js — 21 Game Online Multiplayer Server
// Run: node server.js
// Requires: npm install express socket.io

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const PORT = process.env.PORT || 3000;

// Serve the game
app.use(express.static(path.join(__dirname)));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'index.html')));

// ─── Game rooms ───
const rooms = {}; // roomCode -> gameState

function makeCode(){
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for(let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function buildDeck(){
  const d = [];
  for(let i = 1; i <= 11; i++) d.push(i);
  for(let i = d.length - 1; i > 0; i--){
    const j = Math.floor(Math.random() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

function initRoom(room){
  const deck = buildDeck();
  const hands = [[], []];
  hands[0].push(deck.pop());
  hands[1].push(deck.pop());
  const players = rooms[room] ? rooms[room].players.slice() : [null, null];
  rooms[room] = {
    deck, hands,
    currentPlayer: Math.random() < 0.5 ? 0 : 1,
    lastActionWasStay: false,
    prevStayedPlayer: -1,
    gameOn: true,
    players,
    retryVotes: new Set(),
  };
  return rooms[room];
}

// Build what each player can see
// Player sees: all of their own cards, opponent's face-up cards only (not index 0 = first hidden card)
function buildVisibleHands(state, forPlayer){
  return state.hands.map((hand, pIdx) => {
    return hand.map((num, cardIdx) => {
      const isOwn = pIdx === forPlayer;
      const hidden = !isOwn && cardIdx === 0 && state.gameOn; // hide opponent's first card during game
      return { num, hidden };
    });
  });
}

function buildStateFor(room, forPlayer){
  const s = rooms[room];
  return {
    deck: s.deck,
    hands: s.hands,
    currentPlayer: s.currentPlayer,
    lastActionWasStay: s.lastActionWasStay,
    prevStayedPlayer: s.prevStayedPlayer,
    gameOn: s.gameOn,
    visibleHands: buildVisibleHands(s, forPlayer),
    statusMsg: s.gameOn
      ? (s.currentPlayer === forPlayer ? "Your turn." : "Opponent's turn.")
      : '',
  };
}

// ─── Socket events ───
io.on('connection', (socket) => {
  console.log('Connected:', socket.id);

  socket.on('create-room', () => {
    let code;
    do { code = makeCode(); } while(rooms[code]);

    rooms[code] = {
      deck: [], hands: [[], []],
      players: [socket.id, null],
      currentPlayer: 0, lastActionWasStay: false,
      prevStayedPlayer: -1, gameOn: false,
    };

    socket.join(code);
    socket.data.room = code;
    socket.data.playerIdx = 0;
    socket.emit('room-created', { room: code, playerIdx: 0 });
    console.log('Room created:', code);
  });

  socket.on('join-room', ({ room }) => {
    const r = rooms[room];
    if(!r){ socket.emit('room-error', 'Room not found.'); return; }
    if(r.players[1]){ socket.emit('room-error', 'Room is full.'); return; }

    r.players[1] = socket.id;
    socket.join(room);
    socket.data.room = room;
    socket.data.playerIdx = 1;
    socket.emit('room-joined', { room, playerIdx: 1 });

    // Both players connected — start the game
    const state = initRoom(room);
    const p0 = io.sockets.sockets.get(r.players[0]);
    const p1 = io.sockets.sockets.get(r.players[1]);
    if(p0) p0.emit('game-start', buildStateFor(room, 0));
    if(p1) p1.emit('game-start', buildStateFor(room, 1));
    console.log('Game started in room:', room);
  });

  socket.on('action', ({ room, type }) => {
    const s = rooms[room];
    if(!s || !s.gameOn) return;
    const pIdx = socket.data.playerIdx;
    if(s.currentPlayer !== pIdx) return; // not your turn

    if(type === 'hit'){
      const c = s.deck.pop();
      if(!c){ endServerGame(room); return; }
      s.hands[s.currentPlayer].push(c);
      s.lastActionWasStay = false;
      s.prevStayedPlayer = -1;
      if(s.deck.length === 0){ endServerGame(room); return; }
      s.currentPlayer = (s.currentPlayer + 1) % 2;
    }

    if(type === 'stay'){
      if(s.lastActionWasStay && s.prevStayedPlayer !== s.currentPlayer){
        endServerGame(room); return;
      }
      s.lastActionWasStay = true;
      s.prevStayedPlayer = s.currentPlayer;
      s.currentPlayer = (s.currentPlayer + 1) % 2;
    }

    // Broadcast updated state to each player
    emitStateToAll(room);
  });

  socket.on('retry', ({ room }) => {
    const r = rooms[room];
    if(!r) return;
    if(!r.retryVotes) r.retryVotes = new Set();
    r.retryVotes.add(socket.data.playerIdx);
    io.to(room).emit('retry-vote', { votes: r.retryVotes.size });
    console.log('Retry vote in room', room, '— votes:', r.retryVotes.size);
    if(r.retryVotes.size >= 2){
      r.retryVotes = new Set();
      // Save players before initRoom overwrites the room entry
      const players = r.players.slice();
      initRoom(room);
      players.forEach((id, pIdx) => {
        const sock = io.sockets.sockets.get(id);
        if(sock) sock.emit('game-start', buildStateFor(room, pIdx));
      });
      console.log('Rematch started in room:', room);
    }
  });

  socket.on('disconnect', () => {
    const room = socket.data.room;
    if(room && rooms[room]){
      io.to(room).emit('room-error', 'Opponent disconnected.');
      delete rooms[room];
    }
    console.log('Disconnected:', socket.id);
  });
});

function endServerGame(room){
  const s = rooms[room];
  s.gameOn = false;
  // Emit game-over with full reveal
  s.players.forEach((id, pIdx) => {
    const sock = io.sockets.sockets.get(id);
    if(sock){
      const state = buildStateFor(room, pIdx);
      // Reveal all cards on game over
      state.visibleHands = s.hands.map(hand => hand.map(num => ({ num, hidden: false })));
      sock.emit('game-over', state);
    }
  });
}

function emitStateToAll(room){
  const s = rooms[room];
  s.players.forEach((id, pIdx) => {
    const sock = io.sockets.sockets.get(id);
    if(sock) sock.emit('game-state', buildStateFor(room, pIdx));
  });
}

server.listen(PORT, () => {
  console.log(`\n🃏  21 Game Server running at http://localhost:${PORT}\n`);
});
