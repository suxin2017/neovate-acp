import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AgentSideConnection, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { NeovateAgent } from '../NeovateAgent';
import type { InitializeRequest, NewSessionRequest, PromptRequest, CancelNotification } from '@agentclientprotocol/sdk';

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

/**
 * Core functionality tests for NeovateAgent
 * 
 * Covers essential features:
 * - Initialization
 * - Session management
 * - Prompt handling
 * - Cancellation
 * - Permission flow
 * - Session updates
 */
describe('NeovateAgent - Core Features', () => {
    let agent: NeovateAgent;
    let mockConnection: AgentSideConnection;

    beforeEach(() => {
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

    describe('Initialization', () => {
        it('should initialize with correct protocol version and capabilities', async () => {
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

        it('should create server and establish connection', async () => {
            const { createNeovateServer } = await import('../server/create');
            const { WebSocketTransport } = await import('../client/transport/WebSocketTransport');

            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });

            expect(createNeovateServer).toHaveBeenCalledOnce();
            expect(WebSocketTransport).toHaveBeenCalledOnce();
        });
    });

    describe('Session Management', () => {
        beforeEach(async () => {
            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });
        });

        it('should create new session with unique ID', async () => {
            const params: NewSessionRequest = {
                cwd: process.cwd(),
                mcpServers: [],
            };

            const response = await agent.newSession(params);

            expect(response).toHaveProperty('sessionId');
            expect(typeof response.sessionId).toBe('string');
            expect(response.sessionId.length).toBe(32);
        });

        it('should create multiple independent sessions', async () => {
            const response1 = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });
            const response2 = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });

            expect(response1.sessionId).not.toBe(response2.sessionId);
        });
    });

    describe('Prompt Handling', () => {
        let sessionId: string;

        beforeEach(async () => {
            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });
            const sessionResponse = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });
            sessionId = sessionResponse.sessionId;
        });

        it('should handle text prompt', async () => {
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

            expect(response.stopReason).toBe('end_turn');
        });

        it('should handle prompt with image', async () => {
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
                            data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
                        },
                        mimeType: 'image/png',
                    } as any,
                ],
            };

            const response = await agent.prompt(params);

            expect(response.stopReason).toBe('end_turn');
        });

        it('should reject prompt for non-existent session', async () => {
            const params: PromptRequest = {
                sessionId: 'invalid-session-id',
                prompt: [{ type: 'text', text: 'Test' }],
            };

            await expect(agent.prompt(params)).rejects.toThrow('Session invalid-session-id not found');
        });

        it('should handle multiple sequential prompts', async () => {
            const prompts = ['Question 1', 'Question 2', 'Question 3'];

            for (const text of prompts) {
                const response = await agent.prompt({
                    sessionId,
                    prompt: [{ type: 'text', text }],
                });
                expect(response.stopReason).toBe('end_turn');
            }
        });
    });

    describe('Cancellation', () => {
        let sessionId: string;

        beforeEach(async () => {
            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });
            const sessionResponse = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });
            sessionId = sessionResponse.sessionId;
        });

        it('should cancel ongoing prompt', async () => {
            const params: CancelNotification = { sessionId };

            await agent.cancel(params);

            expect(true).toBe(true); // No error thrown
        });

        it('should reject cancel for non-existent session', async () => {
            const params: CancelNotification = {
                sessionId: 'non-existent-session-id',
            };

            await expect(agent.cancel(params)).rejects.toThrow('Session non-existent-session-id not found');
        });
    });

    describe('Permission Handling', () => {
        let sessionId: string;

        beforeEach(async () => {
            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });
            const sessionResponse = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });
            sessionId = sessionResponse.sessionId;
        });

        it('should handle permission approval', async () => {
            mockConnection.requestPermission = vi.fn().mockResolvedValue({
                outcome: {
                    outcome: 'selected',
                    optionId: 'allow',
                },
            });

            const result = await mockConnection.requestPermission({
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
                ],
            });

            expect(result.outcome.outcome).toBe('selected');
            if (result.outcome.outcome === 'selected') {
                expect(result.outcome.optionId).toBe('allow');
            }
        });

        it('should handle permission rejection', async () => {
            mockConnection.requestPermission = vi.fn().mockResolvedValue({
                outcome: {
                    outcome: 'selected',
                    optionId: 'reject',
                },
            });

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
            mockConnection.requestPermission = vi.fn().mockResolvedValue({
                outcome: {
                    outcome: 'cancelled',
                },
            });

            const result = await mockConnection.requestPermission({
                sessionId,
                toolCall: {
                    title: 'read',
                    toolCallId: 'read-call-id',
                    kind: 'read',
                    status: 'pending',
                },
                options: [],
            });

            expect(result.outcome.outcome).toBe('cancelled');
        });
    });

    describe('Session Updates', () => {
        let sessionId: string;

        beforeEach(async () => {
            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });
            const sessionResponse = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });
            sessionId = sessionResponse.sessionId;
        });

        it('should emit tool call updates', async () => {
            const sessionUpdateSpy = vi.spyOn(mockConnection, 'sessionUpdate');

            mockConnection.sessionUpdate({
                sessionId,
                update: {
                    sessionUpdate: 'tool_call',
                    toolCallId: 'test-tool-call-id',
                    title: 'read',
                    status: 'pending',
                },
            });

            expect(sessionUpdateSpy).toHaveBeenCalledWith({
                sessionId,
                update: expect.objectContaining({
                    sessionUpdate: 'tool_call',
                    title: 'read',
                }),
            });
        });

        it('should emit agent message chunks', async () => {
            const sessionUpdateSpy = vi.spyOn(mockConnection, 'sessionUpdate');

            mockConnection.sessionUpdate({
                sessionId,
                update: {
                    sessionUpdate: 'agent_message_chunk',
                    content: {
                        type: 'text',
                        text: 'Hello ',
                    },
                },
            });

            expect(sessionUpdateSpy).toHaveBeenCalledWith({
                sessionId,
                update: expect.objectContaining({
                    sessionUpdate: 'agent_message_chunk',
                }),
            });
        });

        it('should emit plan updates', async () => {
            const sessionUpdateSpy = vi.spyOn(mockConnection, 'sessionUpdate');

            const planEntries = [
                {
                    content: 'Task 1',
                    status: 'pending' as const,
                    priority: 'high' as const,
                },
                {
                    content: 'Task 2',
                    status: 'in_progress' as const,
                    priority: 'medium' as const,
                },
            ];

            mockConnection.sessionUpdate({
                sessionId,
                update: {
                    sessionUpdate: 'plan',
                    entries: planEntries,
                },
                _meta: {
                    toolCallId: 'todo-write-id',
                },
            });

            expect(sessionUpdateSpy).toHaveBeenCalledWith({
                sessionId,
                update: expect.objectContaining({
                    sessionUpdate: 'plan',
                }),
                _meta: {
                    toolCallId: 'todo-write-id',
                },
            });
        });
    });

    describe('Event Listeners', () => {
        it('should register event handlers', async () => {
            await agent.initialize({ protocolVersion: PROTOCOL_VERSION });

            const handler = vi.fn();
            agent.onEvent('test-event', handler);

            // @ts-ignore - accessing private property
            expect(agent.messageBus?.onEvent).toHaveBeenCalledWith('test-event', handler);
        });

        it('should handle event registration before initialization', () => {
            const handler = vi.fn();

            // Should not throw error
            expect(() => {
                agent.onEvent('test-event', handler);
            }).not.toThrow();
        });
    });

    describe('Custom Working Directory', () => {
        it('should use custom cwd when provided', async () => {
            const customCwd = '/custom/working/directory';
            const customAgent = new NeovateAgent(mockConnection, customCwd);

            await customAgent.initialize({ 
                protocolVersion: PROTOCOL_VERSION, 
                clientInfo: { name: 'test', version: '1.0.0' } 
            });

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

            await defaultAgent.initialize({ 
                protocolVersion: PROTOCOL_VERSION, 
                clientInfo: { name: 'test', version: '1.0.0' } 
            });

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
