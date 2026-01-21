import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MessageBus } from "./client/messaging/MessageBus";
import { WebSocketTransport } from "./client/transport/WebSocketTransport";
import { HandlerInput, HandlerMethod, HandlerOutput } from "./nodeBridge.types";
import { createNeovateServer } from './server/create';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const server = await createNeovateServer();
console.log('Server URL:', server.url);
const newTransport = new WebSocketTransport({
    url: server.url,
    reconnectInterval: 1000,
    maxReconnectInterval: 30000,
    shouldReconnect: true,
})
console.log('Transport created');
const newMessageBus = new MessageBus();
newMessageBus.setTransport(newTransport);
console.log('About to connect transport');
await newTransport.connect();
console.log('Transport connected');
function request<K extends HandlerMethod>(
    method: K,
    params: HandlerInput<K>,
): Promise<HandlerOutput<K>> {
    return newMessageBus.request(method, params)
}

console.log('About to call slashCommand.list');
const models = await request('slashCommand.list', {
    cwd: path.resolve(__dirname, '../demo')
})


console.log(JSON.stringify(models))