import { Agent, AgentSideConnection, AuthenticateRequest, AuthenticateResponse, CancelNotification, Diff, ForkSessionRequest, ForkSessionResponse, InitializeRequest, InitializeResponse, ListSessionsRequest, ListSessionsResponse, LoadSessionRequest, LoadSessionResponse, ModelInfo, NewSessionRequest, NewSessionResponse, PromptRequest, PromptResponse, PROTOCOL_VERSION, ResumeSessionRequest, ResumeSessionResponse, SessionModelState, SessionUpdate, SetSessionConfigOptionRequest, SetSessionConfigOptionResponse, SetSessionModelRequest, SetSessionModelResponse, SetSessionModeRequest, SetSessionModeResponse, ToolCallContent } from '@agentclientprotocol/sdk';
import { createNeovateServer } from './server/create';
import { WebSocketTransport } from './client/transport/WebSocketTransport';
import { MessageBus } from './client/messaging/MessageBus';
import { HandlerInput, HandlerMethod, HandlerOutput } from './nodeBridge.types';
import type { LanguageModelV2StreamPart } from '@ai-sdk/provider';
import type { SDKMessage } from '@neovate/code';
import { ApprovalCategory, NormalizedMessage, SlashCommand, ToolResultPart, ToolUse } from './client/types/message';
import { coverKind, extractToolResultParts, extractToolUseParts, getDiffText, getResultText, isSlashCommand, parseSlashCommand, safeParseJson } from './utils/messageHelpers';

interface Provider {
    id: string;
    name: string;
    doc?: string;
    validEnvs: string[];
    env?: string[];
    apiEnv?: string[];
    hasApiKey: boolean;
}

export class NeovateAgent implements Agent {
    private connection: AgentSideConnection;
    private sessions: Map<string, AgentSession>;
    private messageBus?: MessageBus;
    private defaultCwd: string;

    onEvent<T,>(event: string, handler: (data: T) => void) {
        this.messageBus?.onEvent<T>(event, handler);
    }

    constructor(connection: AgentSideConnection, defaultCwd: string = process.cwd()) {
        this.connection = connection;
        this.sessions = new Map();
        this.defaultCwd = defaultCwd;
    }

    async getCanUseModels(): Promise<SessionModelState | void> {

        const providersRes = await this.request('providers.list', { cwd: this.defaultCwd });
        const providersData = providersRes.data.providers as Provider[];

        // Filter to only show providers that have API keys configured
        const configuredProviders = providersData.filter(
            (provider) => provider.hasApiKey,
        );

        if (configuredProviders.length === 0) {
            return;
        }

        const modelState = await this.request('models.list', { cwd: this.defaultCwd })
        console.log('modelState: ' + JSON.stringify(modelState, null, 0))
        const filteredModels = modelState.data.groupedModels.filter((provider) => configuredProviders.some(item => item.id === provider.providerId))

        // modelState.data.currentModel.provider.models
        const availableModels: ModelInfo[] = filteredModels.map((provider) => provider.models).flat().map(item => ({
            modelId: item.value,
            name: item.name
        }));

        return {
            availableModels,
            currentModelId: `${modelState.data.currentModel.provider.id}/${modelState.data.currentModelInfo?.modelId ?? ''}`
        }
    }

    async initialize(params: InitializeRequest): Promise<InitializeResponse> {
        const server = await createNeovateServer();
        const newTransport = new WebSocketTransport({
            url: server.url,
            reconnectInterval: 1000,
            maxReconnectInterval: 30000,
            shouldReconnect: true,
        })
        const newMessageBus = new MessageBus();
        newMessageBus.setTransport(newTransport);
        this.messageBus = newMessageBus;

        await newTransport.connect();

        return {
            protocolVersion: PROTOCOL_VERSION,
            agentCapabilities: {
               
            },
        }
    }

    request<K extends HandlerMethod>(
        method: K,
        params: HandlerInput<K>,
    ): Promise<HandlerOutput<K>> {
        return this.messageBus!.request(method, params)
    }

    async newSession(params: NewSessionRequest): Promise<NewSessionResponse> {
        const sessionId = Array.from(crypto.getRandomValues(new Uint8Array(16)))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");

        const models = await this.getCanUseModels();
        const agentSession = new AgentSession(sessionId, this.messageBus!, this.connection);
        this.sessions.set(sessionId, agentSession);
        await agentSession.init();
        return {
            sessionId,
            models: models ? models : undefined
        };
    }
    loadSession?(params: LoadSessionRequest): Promise<LoadSessionResponse> {
        throw new Error('Method not implemented.');
    }
    unstable_forkSession?(params: ForkSessionRequest): Promise<ForkSessionResponse> {
        throw new Error('Method not implemented.');
    }
    unstable_listSessions?(params: ListSessionsRequest): Promise<ListSessionsResponse> {
        throw new Error('Method not implemented.');
    }
    unstable_resumeSession?(params: ResumeSessionRequest): Promise<ResumeSessionResponse> {
        throw new Error('Method not implemented.');
    }
    async setSessionMode?(params: SetSessionModeRequest): Promise<SetSessionModeResponse | void> {
        throw new Error('Method not implemented.');

    }
    async unstable_setSessionModel?(params: SetSessionModelRequest): Promise<SetSessionModelResponse | void> {
        await this.request('config.set', {
            cwd: this.defaultCwd,
            key: 'model',
            value: params.modelId,
            isGlobal: true,
        });
        await this.request('project.clearContext', {});
    }
    unstable_setSessionConfigOption?(params: SetSessionConfigOptionRequest): Promise<SetSessionConfigOptionResponse> {
        throw new Error('Method not implemented.');
    }
    authenticate(params: AuthenticateRequest): Promise<AuthenticateResponse | void> {
        throw new Error('Method not implemented.');
    }
    async prompt(params: PromptRequest): Promise<PromptResponse> {
        const { sessionId, prompt } = params;

        const session = this.sessions.get(sessionId);
        if (!session) {
            throw new Error(`Session ${sessionId} not found`);
        }
        return await session.prompt(params)
    }
    async cancel(params: CancelNotification): Promise<void> {
        const session = this.sessions.get(params.sessionId);

        if (!session) {
            throw new Error(`Session ${params.sessionId} not found`);
        }

        await session.abort();
    }
    extMethod?(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
        throw new Error('Method not implemented.');
    }
    extNotification?(method: string, params: Record<string, unknown>): Promise<void> {
        throw new Error('Method not implemented.');
    }

}



class AgentSession {
    private pendingPrompt: AbortController | null = null;
    private readonly defaultCwd: string = process.cwd();

    constructor(
        private readonly id: string,
        private readonly messageBus: MessageBus,
        private readonly connection: AgentSideConnection,
    ) { }


    private request<K extends HandlerMethod>(
        method: K,
        params: HandlerInput<K>,
    ): Promise<HandlerOutput<K>> {
        return this.messageBus!.request(method, params)
    }

    async init() {
        // Initialize the session on the backend
        await this.request('session.initialize', {
            cwd: this.defaultCwd,
            sessionId: this.id,
        });
        this.listenChunkEvent();
        this.initPermission();
        setTimeout(() => {
            this.initSlashCommand()
        }, 0)
    }

    async initSlashCommand() {
        const slashListRes = await this.request('slashCommand.list', {
            cwd: this.defaultCwd
        })
        const slashCommands: {
            command: SlashCommand;
        }[] = slashListRes.data.slashCommands;

        const availableCommands = slashCommands.filter(slashCommand => slashCommand.command.type !== 'local-jsx' && slashCommand.command.type !== 'local').map(slashCommand => {
            return {
                "name": slashCommand.command.name,
                "description": slashCommand.command.description,
                "input": {
                    "hint": "query to search for"
                }
            }
        })
        this.connection.sessionUpdate({
            sessionId: this.id,
            update: {
                "sessionUpdate": "available_commands_update",
                availableCommands
            }
        })
    }

    async initPermission() {
        this.messageBus.registerHandler('toolApproval', async (data: {
            toolUse: ToolUse;
            category?: ApprovalCategory;
        }) => {
            const { toolUse, category } = data;
            const permissionResponse = await this.connection.requestPermission({
                sessionId: this.id,
                toolCall: {
                    toolCallId: toolUse.callId,
                    kind: coverKind(category),
                    status: "pending",
                },
                options: [
                    {
                        kind: "allow_once",
                        name: "Allow this change",
                        optionId: "allow",
                    },
                    {
                        kind: "reject_once",
                        name: "Skip this change",
                        optionId: "reject",
                    },
                ],
            });
            if (permissionResponse.outcome.outcome === "cancelled") {
                return {
                    approved: false,
                };
            }
            switch (permissionResponse.outcome.optionId) {
                case "allow": {
                    return {
                        approved: true,
                    };
                }
                case "reject": {
                    return {
                        approved: false,
                    }
                }
                default:
                    throw new Error(
                        `Unexpected permission outcome ${permissionResponse.outcome}`,
                    );
            }

        },)
    }

    async listenChunkEvent() {

        this.messageBus.onEvent('message', (data: {
            message: NormalizedMessage
        }) => {
            const { message } = data;

            const toolResultParts = extractToolResultParts(message)

            if (toolResultParts) {
                for (const toolResult of toolResultParts) {
                    if (toolResult.name === 'todoWrite') {
                        if (toolResult.result?.returnDisplay
                            && typeof toolResult.result.returnDisplay === 'object'
                            && toolResult.result.returnDisplay.type === 'todo_write') {

                            const entries = toolResult.result.returnDisplay.newTodos.map((item) => ({
                                content: item.content,
                                status: item.status,
                                priority: item.priority
                            }))
                            this.connection.sessionUpdate({
                                sessionId: this.id,
                                update: {
                                    sessionUpdate: "plan",
                                    entries,
                                },
                                _meta: {
                                    toolCallId: toolResult.id,
                                }
                            });
                            continue;
                        }
                    }

                    let content: Array<ToolCallContent> = [
                        {
                            type: "content",
                            content: {
                                type: "text",
                                text: getResultText(toolResult.result),
                            },
                        },

                    ];
                    let diffContent = getDiffText(toolResult)

                    if (diffContent) {
                        content.push({
                            type: "diff",
                            ...diffContent
                        })
                    }

                    this.connection.sessionUpdate({
                        sessionId: this.id,
                        update: {
                            sessionUpdate: "tool_call_update",
                            toolCallId: toolResult.id || '',
                            status: "completed",
                            content,
                            rawInput: toolResult.input,
                            rawOutput: toolResult.result
                        }
                    });
                }
            }
        })

        this.messageBus.onEvent('chunk', (data: {
            chunk: LanguageModelV2StreamPart,
            requestId: string
        }) => {
            const { chunk } = data;
            if (chunk.type === 'reasoning-delta') {
                this.connection.sessionUpdate({
                    sessionId: this.id,
                    update: {
                        sessionUpdate: "agent_thought_chunk",
                        content: {
                            type: 'text',
                            text: chunk.delta
                        }
                    }
                });
            }

            if (chunk.type === 'tool-call') {
                if (chunk.toolName === 'todoWrite') {
                    return;
                }
                const inputParams = safeParseJson(chunk.input)
                const update: SessionUpdate = {
                    sessionUpdate: "tool_call",
                    toolCallId: chunk.toolCallId,
                    title: chunk.toolName,
                    status: "pending",
                }
                if (chunk.toolName === 'bash') {
                    update.title = `${inputParams?.command ?? ''}`
                    update.kind = "execute"
                }
                if (chunk.toolName === 'read') {
                    update.kind = "read"
                    update.title = `read ${inputParams?.file_path ?? ''}`
                    update.locations = [{
                        path: inputParams?.file_path ?? ''
                    }]
                }
                if (chunk.toolName === 'fetch') {
                    update.title = `fetch ${inputParams?.url ?? ''}`
                    update.kind = "fetch"
                }
                if (chunk.toolName === 'write') {
                    update.title = `write ${inputParams?.file_path ?? ''}`
                    update.kind = "edit"
                }
                if (chunk.toolName === 'glob') {
                    update.title = `glob ${inputParams?.pattern ?? ''}`
                    update.kind = "search"
                }
                if (chunk.toolName === 'grep') {
                    update.title = `grep ${inputParams?.pattern ?? ''} ${inputParams?.search_path ?? ''}`
                    update.kind = "search"
                }

                this.connection.sessionUpdate({
                    sessionId: this.id,
                    update
                });

                console.log('tool call: ' + JSON.stringify(chunk, null, 0))
            }
            // 只处理 text-delta 类型的数据块
            if (chunk.type === 'text-delta') {
                this.connection.sessionUpdate({
                    sessionId: this.id,
                    update: {
                        sessionUpdate: 'agent_message_chunk',
                        content: {
                            type: 'text',
                            text: chunk.delta
                        }
                    }
                });
            }
        });
    }



    async prompt(params: PromptRequest): Promise<PromptResponse> {
        const { sessionId, prompt } = params;
        // Abort any pending prompt and create new abort controller
        this.pendingPrompt?.abort();
        this.pendingPrompt = new AbortController();

        try {
            // Convert ContentBlock[] to message format
            const messageText = prompt
                .filter((block) => block.type === 'text')
                .map((block) => (block as any).text)
                .join('\n');


            const imageAttachments = prompt
                .filter((block) => block.type === 'image')
                .map((block) => {
                    const imageBlock = block as any;
                    return {
                        type: 'image' as const,
                        source: imageBlock.source,
                        mimeType: imageBlock.mimeType,
                    };
                });


            if (isSlashCommand(messageText)) {
                const parsed = parseSlashCommand(messageText);
                const result = await this.request('slashCommand.get', {
                    cwd: this.defaultCwd,
                    command: parsed.command,
                });
                const commandEntry = result.data?.commandEntry;
                if (commandEntry) {
                    const userMessage = {
                        role: 'user',
                        content: messageText,
                    };
                    const command = commandEntry.command;
                    const type = command.type;
                    const isPrompt = type === 'prompt';
                    if (isPrompt) {
                        await this.request('session.addMessages', {
                            cwd: this.defaultCwd,
                            sessionId,
                            messages: [userMessage],
                        });

                    }
                    // TODO: save local type command's messages to history
                    if (isPrompt) {
                        const result = await this.request('slashCommand.execute', {
                            cwd: this.defaultCwd,
                            sessionId,
                            command: parsed.command,
                            args: parsed.args,
                        });
                        if (result.success) {
                            const messages = result.data.messages;
                            console.log('slashCommand message' + JSON.stringify(messages, null, 0))
                            if (isPrompt) {
                                await this.request('session.addMessages', {
                                    cwd: this.defaultCwd,
                                    sessionId,
                                    messages,
                                });
                            }
                        }
                        if (isPrompt) {
                            console.log('neovate: start send')
                            // Send the message to the session
                            const response = await this.request('session.send', {
                                message: messageText || null,
                                cwd: this.defaultCwd,
                                sessionId,
                                planMode: false,
                                attachments: imageAttachments.length > 0 ? imageAttachments : undefined,
                            });
                            console.log('neovate: end send')
                            if (response.success) {
                                return {
                                    stopReason: 'end_turn',
                                };
                            }
                            return {
                                stopReason: 'end_turn',
                            };
                        }
                    }
                } else {
                    throw new Error(
                        `Unknown slash command type: ${commandEntry.command.type}`,
                    );
                }
                // set({ status: 'slash_command_executing' });
            }

            // Send the message to the session
            const response = await this.request('session.send', {
                message: messageText || null,
                cwd: this.defaultCwd,
                sessionId,
                planMode: false,
                attachments: imageAttachments.length > 0 ? imageAttachments : undefined,
            });
            if (response.success) {
                return {
                    stopReason: 'end_turn',
                };
            }
        } catch (err) {
            // Check if this was a cancellation
            if (this.pendingPrompt.signal.aborted) {
                return { stopReason: 'cancelled' };
            }

            throw err;
        }

        this.pendingPrompt = null;

        return {
            stopReason: 'end_turn',
        };
    }

    async abort() {
        // Send cancel request to backend
        await this.request('session.cancel', {
            cwd: this.defaultCwd,
            sessionId: this.id,
        });
    }
}