import baileys from "@whiskeysockets/baileys"
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = baileys

import express from "express"
import qrcode from "qrcode"
import cors from "cors"
import fs from "fs"

// ============================
// VARIABEL GLOBAL
// ============================
let sock
let sessionInitialized = false
let currentQR = null
let messageHistory = [] // histori pesan

// ============================
// FUNGSI KONEKSI WHATSAPP
// ============================
async function connectWA() {
  const { state, saveCreds } = await useMultiFileAuthState("./session")
  sock = makeWASocket({ auth: state })

  // simpan session
  sock.ev.on("creds.update", saveCreds)

  // event update koneksi
  sock.ev.on("connection.update", ({ connection, qr, lastDisconnect }) => {
    if (qr) {
      currentQR = qr
      console.log("📌 Scan QR Code berikut untuk login WhatsApp")
      qrcode.toString(qr, { type: "terminal" }, (err, url) => {
        if (!err) console.log(url)
      })
    }

    if (connection === "open") {
      console.log("✅ WhatsApp Connected")
      sessionInitialized = true
      currentQR = null
    }

    if (connection === "close") {
      const reason = lastDisconnect?.error?.output?.statusCode
      console.log("⚠️ Koneksi terputus:", reason)

      sessionInitialized = false
      currentQR = null

      if (reason !== DisconnectReason.loggedOut) {
        console.log("🔄 Mencoba koneksi ulang...")
        connectWA()
      } else {
        console.log("❌ Session logout, silakan scan ulang QR")
        fs.rmSync("./session", { recursive: true, force: true })
        connectWA()
      }
    }
  })
}

connectWA()

// ============================
// EXPRESS SERVER
// ============================
const app = express()
app.use(cors())
app.use(express.json())

// API kirim pesan
app.post("/send", async (req, res) => {
  if (!sessionInitialized) {
    console.log("❌ Gagal kirim: WA belum terhubung!")
    return res.status(400).json({ error: "WA belum terhubung!" })
  }

  let { number, message } = req.body

  try {
    // pastikan format nomor benar (ganti 0 depan jadi 62)
    number = number.replace(/^0/, "62")
    const jid = number.includes("@s.whatsapp.net") ? number : number + "@s.whatsapp.net"

    await sock.sendMessage(jid, { text: message })
    console.log(`📨 Pesan berhasil dikirim ke ${jid}: "${message}"`)

    // simpan histori sukses
    messageHistory.push({
      to: jid,
      message: message,
      time: new Date().toLocaleString(),
      status: "✅ Terkirim"
    })
    if (messageHistory.length > 20) messageHistory.shift()

    res.json({ success: true, message: "Pesan terkirim" })
  } catch (e) {
    console.error(`❌ Gagal kirim ke ${number}:`, e)

    // simpan histori gagal
    messageHistory.push({
      to: number,
      message: message,
      time: new Date().toLocaleString(),
      status: "❌ Gagal: " + e.message
    })
    if (messageHistory.length > 20) messageHistory.shift()

    res.status(500).json({ success: false, error: e.message })
  }
})

// API status koneksi
app.get("/status", (req, res) => {
  res.json({ connected: sessionInitialized })
})

// API tampilkan QR
app.get("/qr", (req, res) => {
  if (!currentQR) {
  return res.send(`
    <html>
      <body style="
        display: flex;
        justify-content: center;
        align-items: center;
        height: 100vh;
        margin: 0;
        font-family: Arial, sans-serif;
        background: #f3f4f6;
        color: #333;
        font-size: 20px;
      ">
        ✅ Sudah terhubung atau QR belum tersedia
      </body>
    </html>
  `)
}


  qrcode.toDataURL(currentQR, (err, url) => {
    res.send(`
      <html>
        <body style="font-family: Arial; text-align:center; margin-top:40px">
          <h2>📌 Scan QR Code WhatsApp</h2>
          <img src="${url}" style="width:300px"/>
        </body>
      </html>
    `)
  })
})

// API logout
app.get("/logout", async (req, res) => {
  try {
    if (sock) {
      await sock.logout()
      sessionInitialized = false
      currentQR = null
      fs.rmSync("./session", { recursive: true, force: true })
      console.log("❌ WhatsApp logout berhasil, QR baru akan dibuat")
      connectWA()
      return res.json({ success: true, message: "Logout berhasil, silakan scan QR baru" })
    } else {
      return res.json({ success: false, message: "Belum ada sesi aktif" })
    }
  } catch (err) {
    console.error("Logout error:", err)
    res.json({ success: false, message: "Logout gagal" })
  }
})

// API histori pesan
app.get("/history", (req, res) => {
  res.json(messageHistory)
})

// ============================
// DASHBOARD
// ============================
app.get("/", (req, res) => {
  res.send(`
    <html>
      <head>
        <title>WA Gateway</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 30px; }
          h1 { color: #2c3e50; }
          .card { border: 1px solid #ddd; padding: 20px; border-radius: 8px; margin-bottom: 20px; }
          input, textarea { width: 100%; padding: 10px; margin: 5px 0; }
          button { padding: 10px 15px; background: #27ae60; color: white; border: none; border-radius: 5px; cursor: pointer; }
          button:hover { background: #219150; }
          .status { margin-top: 10px; font-weight: bold; }
          ul { list-style:none; padding:0; }
          li { border-bottom:1px solid #eee; padding:5px 0; }
        </style>
      </head>
      <body>
        <h1>🚀 WA Gateway</h1>

        <div class="card">
          <h2>📌 QR Code</h2>
          <p><a href="/qr" target="_blank">Lihat QR Code</a></p>
        </div>

        <div class="card">
          <h2>📡 Status Koneksi</h2>
          <button onclick="cekStatus()">Cek Status</button>
          <div id="status" class="status"></div>
        </div>

        <div class="card">
          <h2>✉️ Kirim Pesan</h2>
          <form id="sendForm">
            <label>Nomor Tujuan (contoh: 6281234567890)</label>
            <input type="text" id="number" required />
            <label>Pesan</label>
            <textarea id="message" required></textarea>
            <button type="submit">Kirim</button>
          </form>
          <div id="sendResult" class="status"></div>
          <div id="history" style="margin-top:20px; text-align:left">
            <h3>📜 Riwayat Pesan</h3>
            <ul id="historyList"></ul>
          </div>
        </div>

        <div class="card">
          <h2>🚪 Logout</h2>
          <button onclick="logout()">Logout WhatsApp</button>
          <div id="logoutStatus" class="status"></div>
        </div>

        <script>
          async function cekStatus() {
            let res = await fetch('/status')
            let data = await res.json()
            document.getElementById('status').innerText = data.connected ? '✅ Terhubung' : '❌ Belum terhubung'
          }

          async function loadHistory() {
            let res = await fetch('/history')
            let data = await res.json()
            let list = document.getElementById('historyList')
            list.innerHTML = ""
            data.slice().reverse().forEach(item => {
              let li = document.createElement('li')
              li.textContent = '[' + item.time + '] ke ' + item.to + ': "' + item.message + '" → ' + item.status
              list.appendChild(li)
            })
          }

          document.getElementById('sendForm').addEventListener('submit', async (e) => {
          e.preventDefault()

          let numberInput = document.getElementById('number')
          let messageInput = document.getElementById('message')

          let number = numberInput.value
          let message = messageInput.value

          let res = await fetch('/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ number, message })
          })
          
          let data = await res.json()
          document.getElementById('sendResult').innerText = data.success 
            ? '✅ ' + data.message 
            : '❌ Gagal: ' + data.error

          // kosongkan input setelah kirim
          numberInput.value = ""
          messageInput.value = ""

          loadHistory()
        })


          async function logout() {
            let res = await fetch('/logout')
            let data = await res.json()
            document.getElementById('logoutStatus').innerText = data.success ? '✅ ' + data.message : '❌ ' + data.message
          }

          // load histori saat pertama kali buka
          loadHistory()
        </script>
      </body>
    </html>
  `)
})

// ============================
// JALANKAN SERVER
// ============================
app.listen(3000, () => console.log("🚀 Server berjalan di http://localhost:3000"))
