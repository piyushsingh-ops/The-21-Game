# 21 — Two Player Card Game

## Pass & Play (no server needed)
Just open `index.html` in your browser. Both players share the same screen and pass the device.

---

## Online Multiplayer (two devices, same network or internet)

### 1. Install dependencies
```
npm install
```

### 2. Start the server
```
npm start
```
Server runs at http://localhost:3000

### 3. Play
- Open http://localhost:3000 on both devices (same network)
- Player 1 clicks **Create Room** → shares the room code
- Player 2 enters the code and clicks **Join**
- Game starts automatically!

---

## Deploying online (so anyone can join from anywhere)
You can deploy to Railway, Render, or Fly.io for free:

### Railway (easiest)
1. Push this folder to GitHub
2. Go to railway.app → New Project → Deploy from GitHub
3. It auto-detects Node.js and runs `npm start`
4. Share the generated URL with your friend
