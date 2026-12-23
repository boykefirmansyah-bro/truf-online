'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

// --- Truf Constants ---
const SUITS = [
  { id: 'C', symbol: '♣', name: 'Keriting', color: 'black', order: 0 },
  { id: 'D', symbol: '♦', name: 'Wajik',    color: 'red',   order: 1 },
  { id: 'H', symbol: '♥', name: 'Hati',     color: 'red',   order: 2 },
  { id: 'S', symbol: '♠', name: 'Sekop',    color: 'black', order: 3 }
];
const SUIT_MAP = Object.fromEntries(SUITS.map(s => [s.id, s]));
const RANKS = ['2','3','4','5','6','7','8','9','10','J','Q','K','A'];
const BOT_NAMES = ['Bot Budi', 'Bot Sari', 'Bot Dika', 'Bot Raka'];

const rooms = new Map();

function bidCountToRank(count) {
  if (count === 1) return 'A';
  if (count >= 2 && count <= 10) return String(count);
  if (count === 11) return 'J';
  if (count === 12) return 'Q';
  if (count === 13) return 'K';
  return null;
}

function hasCardForBid(hand, count, suit) {
  if (count === 0) return true;
  const rank = bidCountToRank(count);
  if (!rank) return false;
  return hand.some(c => c.suit === suit && c.rank === rank);
}

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateCode() : code;
}

function createDeck() {
  const deck = [];
  for (const s of SUITS) {
    for (let r = 0; r < RANKS.length; r++) {
      deck.push({ id: `${RANKS[r]}${s.id}`, suit: s.id, rankIdx: r, rank: RANKS[r] });
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function sortHand(hand) {
  const visualOrder = { S: 0, H: 1, C: 2, D: 3 };
  return hand.sort((a, b) => {
    if (visualOrder[a.suit] !== visualOrder[b.suit]) {
      return visualOrder[a.suit] - visualOrder[b.suit];
    }
    return a.rankIdx - b.rankIdx;
  });
}

function cardScoreForSuit(hand, suitId) {
  let score = 0;
  const ofSuit = hand.filter(c => c.suit === suitId);
  for (const c of hand) {
    const isTrump = c.suit === suitId;
    if (c.rankIdx === 12) score += isTrump ? 1.05 : 0.85;
    else if (c.rankIdx === 11) score += isTrump ? 0.85 : 0.62;
    else if (c.rankIdx === 10) score += isTrump ? 0.55 : 0.30;
    else if (c.rankIdx === 9 && isTrump) score += 0.30;
  }
  if (ofSuit.length >= 4) score += (ofSuit.length - 3) * 0.55;
  if (ofSuit.length >= 5) score += 0.4;
  return score;
}

// Bot MUST obey Rule #2: only bid (count, suit) if that exact card is in hand, or 0
function computeAiBid(hand) {
  let bestSuit = 'S';
  let bestVal = -1;
  for (const s of SUITS) {
    const count = hand.filter(c => c.suit === s.id).length;
    const high = hand.filter(c => c.suit === s.id).reduce((acc, c) => acc + Math.max(0, c.rankIdx - 7), 0);
    const v = count * 1.6 + high * 0.8 + s.order * 0.01;
    if (v > bestVal) { bestVal = v; bestSuit = s.id; }
  }
  const target = Math.max(0, Math.min(8, Math.round(cardScoreForSuit(hand, bestSuit))));

  // Collect all legal bids from cards actually in hand
  const options = [{ count: 0, suit: bestSuit }];
  for (let n = 1; n <= 13; n++) {
    for (const s of SUITS) {
      if (hasCardForBid(hand, n, s.id)) {
        options.push({ count: n, suit: s.id });
      }
    }
  }

  // Pick legal bid closest to estimated trick count (prefer bestSuit on tie)
  let best = options[0];
  let bestScore = Infinity;
  for (const opt of options) {
    const dist = Math.abs(opt.count - target);
    const suitPenalty = opt.suit === bestSuit ? 0 : 0.25;
    const highPenalty = opt.count > 7 ? (opt.count - 7) * 0.6 : 0;
    const total = dist + suitPenalty + highPenalty;
    if (total < bestScore) {
      bestScore = total;
      best = opt;
    }
  }
  return best;
}

function getPlayableCards(hand, currentTrick) {
  if (currentTrick.length === 0) return hand.slice();
  const lead = currentTrick[0].card.suit;
  const sameSuit = hand.filter(c => c.suit === lead);
  return sameSuit.length > 0 ? sameSuit : hand.slice();
}

function determineTrickWinner(trick, trumpSuit) {
  const leadSuit = trick[0].card.suit;
  let best = trick[0];
  for (let i = 1; i < trick.length; i++) {
    const entry = trick[i];
    const bestIsTrump = best.card.suit === trumpSuit;
    const curIsTrump = entry.card.suit === trumpSuit;
    if (curIsTrump && !bestIsTrump) best = entry;
    else if (curIsTrump && bestIsTrump && entry.card.rankIdx > best.card.rankIdx) best = entry;
    else if (!bestIsTrump && entry.card.suit === leadSuit && entry.card.rankIdx > best.card.rankIdx) best = entry;
  }
  return best.seat;
}

function chooseAiCard(room, seat) {
  const hand = room.hands[seat];
  const legal = getPlayableCards(hand, room.currentTrick);
  if (legal.length === 1) return legal[0];
  const target = room.bids[seat] ? room.bids[seat].count : 0;
  const needMore = room.tricksWon[seat] < target;
  const trump = room.trumpSuit;
  const sorted = legal.slice().sort((a, b) => a.rankIdx - b.rankIdx);

  if (room.currentTrick.length === 0) {
    const nonTrump = sorted.filter(c => c.suit !== trump);
    const pool = nonTrump.length > 0 ? nonTrump : sorted;
    return needMore ? (pool[pool.length - 1].rankIdx >= 11 ? pool[pool.length - 1] : pool[0]) : pool[0];
  }

  const leadSuit = room.currentTrick[0].card.suit;
  const winSeat = determineTrickWinner(room.currentTrick, trump);
  const winEntry = room.currentTrick.find(e => e.seat === winSeat);
  const canBeat = (c) => {
    const wIsTrump = winEntry.card.suit === trump;
    if (c.suit === trump && !wIsTrump) return true;
    if (c.suit === trump && wIsTrump) return c.rankIdx > winEntry.card.rankIdx;
    if (!wIsTrump && c.suit === leadSuit) return c.rankIdx > winEntry.card.rankIdx;
    return false;
  };
  const beaters = sorted.filter(canBeat);
  const losers = sorted.filter(c => !canBeat(c));

  if (needMore) {
    if (beaters.length > 0) {
      const nt = beaters.filter(c => c.suit !== trump);
      return nt.length > 0 ? nt[0] : beaters[0];
    }
    const nt = sorted.filter(c => c.suit !== trump);
    return nt.length > 0 ? nt[0] : sorted[0];
  }
  if (losers.length > 0) {
    const nt = losers.filter(c => c.suit !== trump);
    return nt.length > 0 ? nt[nt.length - 1] : losers[losers.length - 1];
  }
  return sorted[0];
}

// Rules #4, #5, #6:
// - Main Bawah (totalBids < 13):
//   - menang == tawaran: bid==0 -> +10, else +bid
//   - kurang: -1 * (bid - won)
//   - lebih:  -2 * (won - bid)
// - Main Atas (totalBids > 13):
//   - menang == tawaran: bid==0 -> +5, else +bid
//   - kurang: -2 * (bid - won)
//   - lebih:  -1 * (won - bid)
function computeRoundScore(bidCount, won, mode) {
  if (won === bidCount) {
    if (bidCount === 0) return mode === 'BAWAH' ? 10 : 5;
    return bidCount;
  }
  const diff = Math.abs(won - bidCount);
  if (won < bidCount) {
    return -(mode === 'ATAS' ? 2 * diff : diff);
  }
  return -(mode === 'ATAS' ? diff : 2 * diff);
}

function createRoom(hostSocketId, hostName) {
  const code = generateCode();
  const room = {
    code,
    hostSeat: 0,
    phase: 'LOBBY', // LOBBY | BID | ADJUST | PLAY | RESOLVE | ROUND_END
    seats: [
      { name: hostName || 'Pemain 1', socketId: hostSocketId, isBot: false, connected: true },
      null,
      null,
      null
    ],
    round: 1,
    dealer: 3,
    hands: [[], [], [], []],
    bids: [null, null, null, null],
    tricksWon: [0, 0, 0, 0],
    scores: [0, 0, 0, 0],
    lastRoundScores: [0, 0, 0, 0],
    history: [],
    currentTurn: 0,
    highestBidder: null,
    trumpSuit: 'S',
    gameMode: null,
    totalBids: 0,
    trickNum: 0,
    currentTrick: [],
    lastTrick: null,
    faceDownTrump: true,
    timer: null,
    statusText: 'Menunggu pemain lain bergabung...'
  };
  rooms.set(code, room);
  return room;
}

function schedule(room, fn, ms) {
  if (room.timer) clearTimeout(room.timer);
  room.timer = setTimeout(() => {
    room.timer = null;
    fn();
  }, ms);
}

function buildPublicState(room, viewerSeat) {
  const flipReveal = room.phase === 'RESOLVE' && room.trickRevealed;
  return {
    code: room.code,
    phase: room.phase,
    hostSeat: room.hostSeat,
    viewerSeat,
    seats: room.seats.map((s, i) => s
      ? { name: s.name, isBot: s.isBot, connected: s.connected, cardCount: room.hands[i].length }
      : null),
    round: room.round,
    trickNum: room.trickNum,
    currentTurn: room.currentTurn,
    bids: room.bids,
    tricksWon: room.tricksWon,
    scores: room.scores,
    lastRoundScores: room.lastRoundScores,
    history: room.history,
    highestBidder: room.highestBidder,
    trumpSuit: room.trumpSuit,
    gameMode: room.gameMode,
    totalBids: room.totalBids,
    faceDownTrump: room.faceDownTrump,
    statusText: room.statusText,
    lastTrick: room.lastTrick,
    trickWinner: room.trickWinner ?? null,
    myHand: viewerSeat >= 0 ? room.hands[viewerSeat] : [],
    currentTrick: room.currentTrick.map(e => ({
      seat: e.seat,
      hidden: e.hidden && !flipReveal && e.seat !== viewerSeat,
      card: (!e.hidden || flipReveal || e.seat === viewerSeat) ? e.card : null
    }))
  };
}

function broadcastRoom(room) {
  room.seats.forEach((s, seat) => {
    if (s && !s.isBot && s.socketId) {
      io.to(s.socketId).emit('room:state', buildPublicState(room, seat));
    }
  });
}

function startRound(room, isNewGame = false) {
  if (isNewGame) {
    room.round = 1;
    room.dealer = 3;
    room.scores = [0, 0, 0, 0];
    room.history = [];
  }
  const deck = createDeck();
  for (let i = 0; i < 4; i++) {
    room.hands[i] = sortHand(deck.slice(i * 13, (i + 1) * 13));
  }
  room.bids = [null, null, null, null];
  room.tricksWon = [0, 0, 0, 0];
  room.currentTrick = [];
  room.highestBidder = null;
  room.gameMode = null;
  room.totalBids = 0;
  room.trickNum = 0;
  room.lastTrick = null;
  room.trickWinner = null;
  room.trickRevealed = false;
  room.phase = 'BID';
  room.currentTurn = (room.dealer + 1) % 4;
  room.statusText = `Ronde ${room.round} dimulai — giliran ${room.seats[room.currentTurn].name} menawar!`;
  broadcastRoom(room);
  maybeRunBotTurn(room);
}

function maybeRunBotTurn(room) {
  if (room.phase !== 'BID' && room.phase !== 'PLAY' && room.phase !== 'ADJUST') return;
  const seatObj = room.seats[room.currentTurn];
  if (!seatObj || !seatObj.isBot) return;

  schedule(room, () => {
    if (room.phase === 'BID') {
      const b = computeAiBid(room.hands[room.currentTurn]);
      handleBid(room, room.currentTurn, b.count, b.suit);
    } else if (room.phase === 'ADJUST') {
      const cur = room.bids[room.currentTurn].count;
      const newCount = cur >= 1 ? cur - 1 : cur + 1;
      handleAdjustBid(room, room.currentTurn, newCount);
    } else if (room.phase === 'PLAY') {
      const c = chooseAiCard(room, room.currentTurn);
      handlePlayCard(room, room.currentTurn, c.id);
    }
  }, 680);
}

function startPlayPhase(room, notePrefix = '') {
  room.totalBids = room.bids.reduce((a, b) => a + b.count, 0);
  room.gameMode = room.totalBids > 13 ? 'ATAS' : 'BAWAH';
  room.phase = 'PLAY';
  room.trickNum = 1;
  room.currentTurn = room.highestBidder;
  const s = SUIT_MAP[room.trumpSuit];
  const modeText = room.gameMode === 'ATAS' ? 'Main Atas' : 'Main Bawah';
  room.statusText = `${notePrefix}${room.seats[room.highestBidder].name} penentu — Truf ${s.symbol} ${s.name} (${modeText}, total ${room.totalBids})`;
  broadcastRoom(room);
  maybeRunBotTurn(room);
}

function handleBid(room, seat, count, suit, socket = null) {
  if (room.phase !== 'BID' || room.currentTurn !== seat) {
    if (socket) socket.emit('room:error', 'Bukan giliran Anda untuk menawar.');
    return;
  }
  if (!SUIT_MAP[suit] || !Number.isInteger(count) || count < 0 || count > 13) {
    if (socket) socket.emit('room:error', 'Pilihan tawaran tidak valid.');
    return;
  }
  // Rule #2: verify player actually holds that card in hand (0/Nol always allowed)
  if (!hasCardForBid(room.hands[seat], count, suit)) {
    const rank = bidCountToRank(count);
    if (socket) socket.emit('room:error', `Kartu ${rank}${SUIT_MAP[suit].symbol} tidak ada di tangan Anda.`);
    return;
  }

  room.bids[seat] = { count, suit };
  const label = count === 0 ? '0 (Nol)' : `${count} ${SUIT_MAP[suit].symbol}`;
  room.statusText = `${room.seats[seat].name} menawar ${label}`;
  room.currentTurn = (seat + 1) % 4;
  broadcastRoom(room);

  if (room.bids.every(b => b !== null)) {
    schedule(room, () => {
      let bestSeat = 0;
      for (let i = 1; i < 4; i++) {
        const cur = room.bids[i];
        const best = room.bids[bestSeat];
        if (cur.count > best.count || (cur.count === best.count && SUIT_MAP[cur.suit].order > SUIT_MAP[best.suit].order)) {
          bestSeat = i;
        }
      }
      room.highestBidder = bestSeat;
      room.trumpSuit = room.bids[bestSeat].suit;
      room.totalBids = room.bids.reduce((a, b) => a + b.count, 0);

      // Rule #3: if totalBids === 13, highest bidder (penentu) MUST adjust up or down!
      if (room.totalBids === 13) {
        room.phase = 'ADJUST';
        room.currentTurn = bestSeat;
        room.gameMode = null;
        room.statusText = `Total tawaran pas 13! ${room.seats[bestSeat].name} (Penentu) wajib menaikkan atau menurunkan tawarannya.`;
        broadcastRoom(room);
        maybeRunBotTurn(room);
      } else {
        startPlayPhase(room);
      }
    }, 650);
  } else {
    maybeRunBotTurn(room);
  }
}

function handleAdjustBid(room, seat, newCount, socket = null) {
  if (room.phase !== 'ADJUST' || room.highestBidder !== seat) return;
  const oldCount = room.bids[seat].count;
  if (!Number.isInteger(newCount) || newCount < 0 || newCount > 13 || newCount === oldCount) {
    if (socket) socket.emit('room:error', 'Pilih angka baru (tidak boleh sama) antara 0 sampai 13.');
    return;
  }
  const delta = newCount - oldCount;
  const dirText = delta > 0 ? `naik ${delta}` : `turun ${Math.abs(delta)}`;
  room.bids[seat] = { count: newCount, suit: room.bids[seat].suit, originalCount: oldCount };
  startPlayPhase(room, `Penentu ${dirText} (${oldCount} → ${newCount})! `);
}

function handlePlayCard(room, seat, cardId) {
  if (room.phase !== 'PLAY' || room.currentTurn !== seat) return;
  const hand = room.hands[seat];
  const legal = getPlayableCards(hand, room.currentTrick);
  const card = legal.find(c => c.id === cardId);
  if (!card) return;

  const idx = hand.findIndex(c => c.id === cardId);
  hand.splice(idx, 1);

  const isCut = room.currentTrick.length > 0 &&
                card.suit === room.trumpSuit &&
                room.currentTrick[0].card.suit !== room.trumpSuit;
  const hidden = room.faceDownTrump && isCut;

  room.currentTrick.push({ seat, card, hidden });
  broadcastRoom(room);

  if (room.currentTrick.length === 4) {
    room.phase = 'RESOLVE';
    const anyHidden = room.currentTrick.some(e => e.hidden);
    room.trickRevealed = !anyHidden;
    room.statusText = anyHidden ? 'Membuka kartu truf tertutup...' : 'Menghitung pemenang putaran...';
    broadcastRoom(room);

    schedule(room, () => {
      room.trickRevealed = true;
      const winner = determineTrickWinner(room.currentTrick, room.trumpSuit);
      room.trickWinner = winner;
      room.tricksWon[winner] += 1;
      room.lastTrick = {
        winner,
        winnerName: room.seats[winner].name,
        cards: room.currentTrick.map(e => ({ seat: e.seat, name: room.seats[e.seat].name, card: e.card }))
      };
      const winCard = room.currentTrick.find(e => e.seat === winner).card;
      room.statusText = `${room.seats[winner].name} menang putaran ${room.trickNum} (${winCard.rank}${SUIT_MAP[winCard.suit].symbol})`;
      broadcastRoom(room);

      schedule(room, () => {
        room.currentTrick = [];
        room.trickWinner = null;
        room.trickRevealed = false;
        if (room.hands[0].length === 0) {
          const deltas = [];
          for (let i = 0; i < 4; i++) {
            const d = computeRoundScore(room.bids[i].count, room.tricksWon[i], room.gameMode);
            deltas.push(d);
            room.scores[i] += d;
          }
          room.lastRoundScores = deltas;
          room.history.push({
            round: room.round,
            trump: room.trumpSuit,
            mode: room.gameMode,
            deltas,
            names: room.seats.map(s => s.name)
          });
          room.dealer = (room.dealer + 1) % 4;
          room.phase = 'ROUND_END';
          room.statusText = `Ronde ${room.round} selesai!`;
          broadcastRoom(room);
        } else {
          room.trickNum += 1;
          room.currentTurn = winner;
          room.phase = 'PLAY';
          room.statusText = `Giliran ${room.seats[winner].name} membuka putaran ${room.trickNum}`;
          broadcastRoom(room);
          maybeRunBotTurn(room);
        }
      }, 1250);
    }, anyHidden ? 800 : 450);
  } else {
    room.currentTurn = (seat + 1) % 4;
    room.statusText = `Giliran ${room.seats[room.currentTurn].name}...`;
    broadcastRoom(room);
    maybeRunBotTurn(room);
  }
}

// --- Socket.IO Events ---
io.on('connection', (socket) => {
  let activeRoomCode = null;
  let activeSeat = -1;

  socket.on('room:create', ({ name } = {}) => {
    const cleanName = (String(name || 'Pemain 1').trim().slice(0, 16)) || 'Pemain 1';
    const room = createRoom(socket.id, cleanName);
    activeRoomCode = room.code;
    activeSeat = 0;
    socket.join(room.code);
    socket.emit('room:joined', { code: room.code, seat: 0 });
    broadcastRoom(room);
  });

  socket.on('room:join', ({ code, name } = {}) => {
    const upper = String(code || '').trim().toUpperCase();
    const room = rooms.get(upper);
    if (!room) {
      socket.emit('room:error', 'Kode room tidak ditemukan. Cek kembali link undangan.');
      return;
    }
    const cleanName = (String(name || '').trim().slice(0, 16)) || 'Pemain';

    // Reconnect by matching name if disconnected
    let seat = room.seats.findIndex(s => s && !s.isBot && !s.connected && s.name.toLowerCase() === cleanName.toLowerCase());
    if (seat === -1) {
      if (room.phase !== 'LOBBY') {
        socket.emit('room:error', 'Permainan sudah dimulai dan tidak ada kursi kosong.');
        return;
      }
      seat = room.seats.findIndex(s => s === null);
      if (seat === -1) {
        socket.emit('room:error', 'Room sudah penuh (4/4 pemain).');
        return;
      }
      room.seats[seat] = { name: cleanName, socketId: socket.id, isBot: false, connected: true };
    } else {
      room.seats[seat].socketId = socket.id;
      room.seats[seat].connected = true;
    }

    activeRoomCode = room.code;
    activeSeat = seat;
    socket.join(room.code);
    socket.emit('room:joined', { code: room.code, seat });
    room.statusText = `${cleanName} bergabung di room ${room.code}`;
    broadcastRoom(room);
  });

  socket.on('room:toggleFaceDown', () => {
    const room = rooms.get(activeRoomCode);
    if (!room || activeSeat !== room.hostSeat) return;
    room.faceDownTrump = !room.faceDownTrump;
    broadcastRoom(room);
  });

  socket.on('room:start', () => {
    const room = rooms.get(activeRoomCode);
    if (!room || activeSeat !== room.hostSeat) return;
    if (room.phase !== 'LOBBY') return;
    for (let i = 0; i < 4; i++) {
      if (!room.seats[i]) {
        room.seats[i] = { name: BOT_NAMES[i], socketId: null, isBot: true, connected: true };
      }
    }
    startRound(room, true);
  });

  socket.on('room:nextRound', () => {
    const room = rooms.get(activeRoomCode);
    if (!room || activeSeat !== room.hostSeat || room.phase !== 'ROUND_END') return;
    room.round += 1;
    startRound(room, false);
  });

  socket.on('game:bid', ({ count, suit } = {}) => {
    const room = rooms.get(activeRoomCode);
    if (!room || activeSeat < 0) return;
    handleBid(room, activeSeat, Number(count), suit, socket);
  });

  socket.on('game:adjust', ({ newCount } = {}) => {
    const room = rooms.get(activeRoomCode);
    if (!room || activeSeat < 0) return;
    handleAdjustBid(room, activeSeat, Number(newCount), socket);
  });

  socket.on('game:playCard', ({ cardId } = {}) => {
    const room = rooms.get(activeRoomCode);
    if (!room || activeSeat < 0) return;
    handlePlayCard(room, activeSeat, cardId);
  });

  socket.on('disconnect', () => {
    if (!activeRoomCode || activeSeat < 0) return;
    const room = rooms.get(activeRoomCode);
    if (!room || !room.seats[activeSeat]) return;
    room.seats[activeSeat].connected = false;
    broadcastRoom(room);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Truf Online berjalan di http://localhost:${PORT}`);
});
