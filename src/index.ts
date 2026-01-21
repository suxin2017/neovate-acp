import { AgentSideConnection, ndJsonStream } from "@agentclientprotocol/sdk";
import { Readable, Writable } from "stream";
import { NeovateAgent } from "./NeovateAgent";

const input = Writable.toWeb(process.stdout);
const output = Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>;

const stream = ndJsonStream(input, output);
const connection = new AgentSideConnection((conn) => {

    const agent = new NeovateAgent(conn)

    return agent;
}, stream);

