import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer } from "./server.ts";
import { createServices } from "./services.ts";

const services = createServices(process.env);
serveStdio(() => createServer(services));
