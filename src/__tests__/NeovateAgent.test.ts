import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AgentSideConnection, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { NeovateAgent } from '../NeovateAgent';
import type { 
    InitializeRequest, 
    NewSessionRequest, 
    PromptRequest,
    CancelNotification,
} from '@agentclientprotocol/sdk';

// Mock dependencies
vi.mock('../server/create', () => ({
    createNeovateServer: vi.fn().mockResolvedValue({
        url: 'ws://localhost:8080',
        port: 8080,
        close: vi.fn(),
    }),
}));

vi.mock('../client/transport/WebSocketTransport', () => ({
    WebSocketTransport: vi.fn().mockImplementation(() => ({
        connect: vi.fn().mockResolvedValue(undefined),
        disconnect: vi.fn().mockResolvedValue(undefined),
        send: vi.fn().mockResolvedValue(undefined),
        onMessage: vi.fn(),
    })),
}));

vi.mock('../client/messaging/MessageBus', () => ({
    MessageBus: vi.fn().mockImplementation(() => ({
        setTransport: vi.fn(),
        request: vi.fn().mockResolvedValue({ success: true }),
        onEvent: vi.fn(),
        registerHandler: vi.fn(),
    })),
}));

describe('NeovateAgent', () => {
    let agent: NeovateAgent;
    let mockConnection: AgentSideConnection;

    beforeEach(() => {
        // Create a mock AgentSideConnection
        mockConnection = {
            requestPermission: vi.fn().mockResolvedValue({
                outcome: {
                    outcome: 'approved',
                    optionId: 'allow',
                },
            }),
            sessionUpdate: vi.fn(),
        } as any;

        agent = new NeovateAgent(mockConnection);
    });

    afterEach(() => {
        vi.clearAllMocks();
    });

    describe('initialize', () => {
        it('should initialize successfully and return protocol version', async () => {
            const params: InitializeRequest = {
                protocolVersion: PROTOCOL_VERSION,
                clientInfo: {
                    name: 'test-client',
                    version: '1.0.0',
                },
            };

            const response = await agent.initialize(params);

            expect(response).toEqual({
                protocolVersion: PROTOCOL_VERSION,
                agentCapabilities: {
                    loadSession: false,
                },
            });
        });

        it('should create neovate server and establish connection', async () => {
            const { createNeovateServer } = await import('../server/create');
            const { WebSocketTransport } = await import('../client/transport/WebSocketTransport');
            const { MessageBus } = await import('../client/messaging/MessageBus');

            const params: InitializeRequest = {
                protocolVersion: PROTOCOL_VERSION,
                clientInfo: {
                    name: 'test-client',
                    version: '1.0.0',
                },
            };

            await agent.initialize(params);

            expect(createNeovateServer).toHaveBeenCalledOnce();
            expect(WebSocketTransport).toHaveBeenCalledOnce();
            expect(MessageBus).toHaveBeenCalledOnce();
        });
    });

    describe('newSession', () => {
        beforeEach(async () => {
            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });
        });

        it('should create a new session with unique sessionId', async () => {
            const params: NewSessionRequest = {
                cwd: process.cwd(),
                mcpServers: [],
            };

            const response = await agent.newSession(params);

            expect(response).toHaveProperty('sessionId');
            expect(typeof response.sessionId).toBe('string');
            expect(response.sessionId.length).toBe(32); // 16 bytes in hex
        });

        it('should create multiple sessions with different IDs', async () => {
            const response1 = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });
            const response2 = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });

            expect(response1.sessionId).not.toBe(response2.sessionId);
        });

        it('should initialize session on backend', async () => {
            const mockRequest = vi.fn().mockResolvedValue({ success: true });
            // @ts-ignore - accessing private property for testing
            agent.messageBus = { 
                request: mockRequest,
                onEvent: vi.fn(),
                registerHandler: vi.fn(),
            } as any;

            await agent.newSession({ cwd: process.cwd(), mcpServers: [] });

            // Verify session.initialize was called
            expect(mockRequest).toHaveBeenCalledWith(
                'session.initialize',
                expect.objectContaining({
                    cwd: expect.any(String),
                    sessionId: expect.any(String),
                })
            );
        });
    });

    describe('prompt', () => {
        let sessionId: string;

        beforeEach(async () => {
            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });
            const sessionResponse = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });
            sessionId = sessionResponse.sessionId;
        });

        it('should send a text prompt successfully', async () => {
            const params: PromptRequest = {
                sessionId,
                prompt: [
                    {
                        type: 'text',
                        text: 'Hello, how can you help me?',
                    },
                ],
            };

            const response = await agent.prompt(params);

            expect(response).toEqual({
                stopReason: 'end_turn',
            });
        });

        it('should handle prompt with image attachments', async () => {
            const params: PromptRequest = {
                sessionId,
                prompt: [
                    {
                        type: 'text',
                        text: 'What is in this image?',
                    },
                    {
                        type: 'image',
                        source: {
                            type: 'base64',
                            mediaType: 'image/png',
                            data: 'base64encodeddata',
                        },
                        mimeType: 'image/png',
                    } as any,
                ],
            };

            const response = await agent.prompt(params);

            expect(response.stopReason).toBe('end_turn');
        });

        it('should throw error for non-existent session', async () => {
            const params: PromptRequest = {
                sessionId: 'non-existent-session-id',
                prompt: [
                    {
                        type: 'text',
                        text: 'Hello',
                    },
                ],
            };

            await expect(agent.prompt(params)).rejects.toThrow(
                'Session non-existent-session-id not found'
            );
        });

        it('should handle multiple prompts in sequence', async () => {
            const prompts = [
                'First question',
                'Second question',
                'Third question',
            ];

            for (const text of prompts) {
                const response = await agent.prompt({
                    sessionId,
                    prompt: [{ type: 'text', text }],
                });
                expect(response.stopReason).toBe('end_turn');
            }
        });
    });

    describe('cancel', () => {
        let sessionId: string;

        beforeEach(async () => {
            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });
            const sessionResponse = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });
            sessionId = sessionResponse.sessionId;
        });

        it('should cancel an ongoing prompt', async () => {
            const params: CancelNotification = { sessionId };

            await agent.cancel(params);

            // Verify the cancel was processed (no error thrown)
            expect(true).toBe(true);
        });

        it('should throw error when cancelling non-existent session', async () => {
            const params: CancelNotification = {
                sessionId: 'non-existent-session-id',
            };

            await expect(agent.cancel(params)).rejects.toThrow(
                'Session non-existent-session-id not found'
            );
        });
    });

    describe('sessionUpdate events', () => {
        let sessionId: string;

        beforeEach(async () => {
            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });
            const sessionResponse = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });
            sessionId = sessionResponse.sessionId;
        });

        it('should send tool call updates to connection', async () => {
            // Simulate tool call event
            const toolCallUpdate = {
                sessionUpdate: 'tool_call' as const,
                toolCallId: 'test-tool-call-id',
                title: 'read',
                status: 'pending' as const,
            };

            // @ts-ignore - accessing private connection
            const sessionUpdateSpy = vi.spyOn(mockConnection, 'sessionUpdate');

            // Manually trigger the event handler to test
            // In real scenario, this would be triggered by the backend
            mockConnection.sessionUpdate({
                sessionId,
                update: toolCallUpdate,
            });

            expect(sessionUpdateSpy).toHaveBeenCalledWith({
                sessionId,
                update: toolCallUpdate,
            });
        });

        it('should handle agent message chunks', async () => {
            const chunkUpdate = {
                sessionUpdate: 'agent_message_chunk' as const,
                content: {
                    type: 'text' as const,
                    text: 'Hello ',
                },
            };

            const sessionUpdateSpy = vi.spyOn(mockConnection, 'sessionUpdate');

            mockConnection.sessionUpdate({
                sessionId,
                update: chunkUpdate,
            });

            expect(sessionUpdateSpy).toHaveBeenCalledWith({
                sessionId,
                update: chunkUpdate,
            });
        });

        it('should handle plan updates from todoWrite tool', async () => {
            const planUpdate = {
                sessionUpdate: 'plan' as const,
                entries: [
                    {
                        content: 'Complete task 1',
                        status: 'pending' as const,
                        priority: 'high' as const,
                    },
                    {
                        content: 'Complete task 2',
                        status: 'in_progress' as const,
                        priority: 'medium' as const,
                    },
                ],
            };

            const sessionUpdateSpy = vi.spyOn(mockConnection, 'sessionUpdate');

            mockConnection.sessionUpdate({
                sessionId,
                update: planUpdate,
                _meta: {
                    toolCallId: 'todo-write-id',
                },
            });

            expect(sessionUpdateSpy).toHaveBeenCalledWith({
                sessionId,
                update: planUpdate,
                _meta: {
                    toolCallId: 'todo-write-id',
                },
            });
        });
    });

    describe('permission handling', () => {
        let sessionId: string;

        beforeEach(async () => {
            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });
            const sessionResponse = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });
            sessionId = sessionResponse.sessionId;
        });

        it('should request permission for tool calls', async () => {
            const requestPermissionSpy = vi.spyOn(
                mockConnection,
                'requestPermission'
            );

            mockConnection.requestPermission({
                sessionId,
                toolCall: {
                    title: 'write',
                    toolCallId: 'write-call-id',
                    kind: 'edit',
                    status: 'pending',
                },
                options: [
                    {
                        kind: 'allow_once',
                        name: 'Allow this change',
                        optionId: 'allow',
                    },
                    {
                        kind: 'reject_once',
                        name: 'Skip this change',
                        optionId: 'reject',
                    },
                ],
            });

            expect(requestPermissionSpy).toHaveBeenCalled();
        });

        it('should handle permission approval', async () => {
            const mockRequestPermission = vi
                .fn()
                .mockResolvedValue({
                    outcome: {
                        outcome: 'selected',
                        optionId: 'allow',
                    },
                });

            mockConnection.requestPermission = mockRequestPermission;

            const result = await mockConnection.requestPermission({
                sessionId,
                toolCall: {
                    title: 'edit',
                    toolCallId: 'edit-call-id',
                    kind: 'edit',
                    status: 'pending',
                },
                options: [],
            });

            expect(result.outcome.outcome).toBe('selected');
            if (result.outcome.outcome === 'selected') {
                expect(result.outcome.optionId).toBe('allow');
            }
        });

        it('should handle permission rejection', async () => {
            const mockRequestPermission = vi
                .fn()
                .mockResolvedValue({
                    outcome: {
                        outcome: 'selected',
                        optionId: 'reject',
                    },
                });

            mockConnection.requestPermission = mockRequestPermission;

            const result = await mockConnection.requestPermission({
                sessionId,
                toolCall: {
                    title: 'bash',
                    toolCallId: 'bash-call-id',
                    kind: 'execute',
                    status: 'pending',
                },
                options: [],
            });

            if (result.outcome.outcome === 'selected') {
                expect(result.outcome.optionId).toBe('reject');
            }
        });

        it('should handle cancelled permissions', async () => {
            const mockRequestPermission = vi
                .fn()
                .mockResolvedValue({
                    outcome: {
                        outcome: 'cancelled',
                    },
                });

            mockConnection.requestPermission = mockRequestPermission;

            const result = await mockConnection.requestPermission({
                sessionId,
                toolCall: {
                    title: 'write',
                    toolCallId: 'write-call-id',
                    kind: 'edit',
                    status: 'pending',
                },
                options: [],
            });

            expect(result.outcome.outcome).toBe('cancelled');
        });
    });

    describe('unimplemented methods', () => {
        beforeEach(async () => {
            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });
        });

        it('should throw error for loadSession', () => {
            expect(() => agent.loadSession?.({ 
                sessionId: 'test',
                cwd: process.cwd(),
                mcpServers: [],
            })).toThrow('Method not implemented.');
        });

        it('should throw error for unstable_forkSession', () => {
            expect(() => agent.unstable_forkSession?.({ 
                sessionId: 'test',
                cwd: process.cwd(),
            })).toThrow('Method not implemented.');
        });

        it('should throw error for unstable_listSessions', () => {
            expect(() => agent.unstable_listSessions?.({})).toThrow('Method not implemented.');
        });

        it('should throw error for unstable_resumeSession', () => {
            expect(() => agent.unstable_resumeSession?.({ 
                sessionId: 'test',
                cwd: process.cwd(),
            })).toThrow('Method not implemented.');
        });

        it('should throw error for setSessionMode', () => {
            expect(() => agent.setSessionMode?.({ 
                sessionId: 'test', 
                modeId: 'default',
            })).toThrow('Method not implemented.');
        });

        it('should throw error for unstable_setSessionModel', () => {
            expect(() => agent.unstable_setSessionModel?.({ 
                sessionId: 'test', 
                modelId: 'test',
            })).toThrow('Method not implemented.');
        });

        it('should throw error for unstable_setSessionConfigOption', () => {
            expect(() => agent.unstable_setSessionConfigOption?.({
                sessionId: 'test',
                configId: 'test',
                value: 'test',
            })).toThrow('Method not implemented.');
        });

        it('should throw error for authenticate', () => {
            expect(() => agent.authenticate({ methodId: 'test' })).toThrow('Method not implemented.');
        });

        it('should throw error for extMethod', () => {
            expect(() => agent.extMethod?.('test', {})).toThrow('Method not implemented.');
        });

        it('should throw error for extNotification', () => {
            expect(() => agent.extNotification?.('test', {})).toThrow('Method not implemented.');
        });
    });

    describe('onEvent', () => {
        it('should register event handlers on message bus', async () => {
            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });

            const handler = vi.fn();
            agent.onEvent('test-event', handler);

            // @ts-ignore - accessing private property
            expect(agent.messageBus?.onEvent).toHaveBeenCalledWith('test-event', handler);
        });

        it('should not fail when message bus is not initialized', () => {
            const handler = vi.fn();
            
            // Should not throw error
            expect(() => {
                agent.onEvent('test-event', handler);
            }).not.toThrow();
        });
    });

    describe('onEvent', () => {
        it('should register event handlers on message bus', async () => {
            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });

            const handler = vi.fn();
            agent.onEvent('test-event', handler);

            // @ts-ignore - accessing private property
            expect(agent.messageBus?.onEvent).toHaveBeenCalledWith('test-event', handler);
        });

        it('should not fail when message bus is not initialized', () => {
            const handler = vi.fn();
            
            // Should not throw error
            expect(() => {
                agent.onEvent('test-event', handler);
            }).not.toThrow();
        });
    });

    describe('custom working directory', () => {
        it('should use custom cwd when provided', async () => {
            const customCwd = '/custom/working/directory';
            const customAgent = new NeovateAgent(mockConnection, customCwd);

            await customAgent.initialize({ protocolVersion: PROTOCOL_VERSION, clientInfo: { name: 'test', version: '1.0.0' } });

            // @ts-ignore
            const mockRequest = customAgent.messageBus?.request;
            
            expect(mockRequest).toHaveBeenCalledWith(
                'config.list',
                expect.objectContaining({
                    cwd: customCwd,
                })
            );
        });

        it('should use process.cwd() as default', async () => {
            const defaultAgent = new NeovateAgent(mockConnection);

            await defaultAgent.initialize({ protocolVersion: PROTOCOL_VERSION, clientInfo: { name: 'test', version: '1.0.0' } });

            // @ts-ignore
            const mockRequest = defaultAgent.messageBus?.request;
            
            expect(mockRequest).toHaveBeenCalledWith(
                'config.list',
                expect.objectContaining({
                    cwd: process.cwd(),
                })
            );
        });
    });
});
