import { createServer } from "http";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { initSocket } from "./realtime/socket.js";

const app = createApp();
const server = createServer(app);
initSocket(server);

server.listen(env.port, () => {
  console.log(`\n🚗 Carpool API listening on http://localhost:${env.port}`);
  console.log(`   Socket.IO ready • CORS origin ${env.clientOrigin}`);
  console.log(`   Razorpay ${env.razorpay.enabled ? "ENABLED (test keys present)" : "DISABLED (no keys yet)"}\n`);
});
