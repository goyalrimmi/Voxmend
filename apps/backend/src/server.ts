import "dotenv/config";
import { createServer } from "node:http";
import app from "./app.js";
import { initializeWebSocket } from "./websocket/ws-server.js";

const PORT = process.env.PORT || 5000;

const httpServer = createServer(app);

initializeWebSocket(httpServer);

httpServer.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
