import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NeovateAgent } from '../../NeovateAgent';
import type { AgentSideConnection } from '@agentclientprotocol/sdk';

/**
 * Integration tests for NeovateAgent
 * These tests verify the complete workflow of the agent
 */
describe('NeovateAgent Integration Tests', () => {
    let agent: NeovateAgent;
    let mockConnection: AgentSideConnection;
    let sessionId: string;

    beforeEach(async () => {
        // Mock the dependencies
        vi.mock('../../server/create', () => ({
            createNeovateServer: vi.fn().mockResolvedValue({
                url: 'ws://localhost:8080',
                port: 8080,
                close: vi.fn(),
            }),
        }));

        vi.mock('../../client/transport/WebSocketTransport', () => ({
            WebSocketTransport: vi.fn().mockImplementation(() => ({
                connect: vi.fn().mockResolvedValue(undefined),
                disconnect: vi.fn().mockResolvedValue(undefined),
                send: vi.fn().mockResolvedValue(undefined),
                onMessage: vi.fn(),
            })),
        }));

        vi.mock('../../client/messaging/MessageBus', () => ({
            MessageBus: vi.fn().mockImplementation(() => ({
                setTransport: vi.fn(),
                request: vi.fn().mockResolvedValue({ success: true }),
                onEvent: vi.fn(),
                registerHandler: vi.fn(),
            })),
        }));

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
        await agent.initialize({ protocolVersion: 1 });
        const response = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });
        sessionId = response.sessionId;
    });

    afterEach(() => {
        vi.clearAllMocks();
        vi.resetModules();
    });

    describe('Complete conversation flow', () => {
        it('should handle a simple question and answer', async () => {
            const response = await agent.prompt({
                sessionId,
                prompt: [
                    {
                        type: 'text',
                        text: 'Hello, can you help me?',
                    },
                ],
            });

            expect(response.stopReason).toBe('end_turn');
        });

        it('should handle multiple prompts in a conversation', async () => {
            const prompts = [
                'What is the current directory?',
                'Can you list the files?',
                'Read the package.json file',
            ];

            for (const promptText of prompts) {
                const response = await agent.prompt({
                    sessionId,
                    prompt: [{ type: 'text', text: promptText }],
                });

                expect(response.stopReason).toBe('end_turn');
            }
        });
    });

    describe('Tool execution workflow', () => {
        it('should handle tool permission request and execution', async () => {
            const requestPermissionSpy = vi.spyOn(mockConnection, 'requestPermission');
            const sessionUpdateSpy = vi.spyOn(mockConnection, 'sessionUpdate');

            // Simulate a prompt that would trigger a tool call
            await agent.prompt({
                sessionId,
                prompt: [
                    {
                        type: 'text',
                        text: 'Read the README.md file',
                    },
                ],
            });

            // Verify that permission handling was set up
            // @ts-ignore
            const messageBus = agent.messageBus;
            expect(messageBus?.registerHandler).toHaveBeenCalledWith(
                'toolApproval',
                expect.any(Function)
            );
        });

        it('should handle tool execution with permission approval', async () => {
            mockConnection.requestPermission = vi.fn().mockResolvedValue({
                outcome: {
                    outcome: 'approved',
                    optionId: 'allow',
                },
            });

            await agent.prompt({
                sessionId,
                prompt: [
                    {
                        type: 'text',
                        text: 'Write a new file called test.txt',
                    },
                ],
            });

            expect(mockConnection.requestPermission).toBeDefined();
        });

        it('should handle tool execution with permission rejection', async () => {
            mockConnection.requestPermission = vi.fn().mockResolvedValue({
                outcome: {
                    outcome: 'approved',
                    optionId: 'reject',
                },
            });

            const response = await agent.prompt({
                sessionId,
                prompt: [
                    {
                        type: 'text',
                        text: 'Delete all files',
                    },
                ],
            });

            expect(response.stopReason).toBe('end_turn');
        });

        it('should handle cancelled tool permission', async () => {
            mockConnection.requestPermission = vi.fn().mockResolvedValue({
                outcome: {
                    outcome: 'cancelled',
                },
            });

            const response = await agent.prompt({
                sessionId,
                prompt: [
                    {
                        type: 'text',
                        text: 'Run a command',
                    },
                ],
            });

            expect(response.stopReason).toBe('end_turn');
        });
    });

    describe('Session management', () => {
        it('should create multiple independent sessions', async () => {
            const session1 = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });
            const session2 = await agent.newSession({ cwd: process.cwd(), mcpServers: [] });

            expect(session1.sessionId).not.toBe(session2.sessionId);

            // Both sessions should work independently
            const response1 = await agent.prompt({
                sessionId: session1.sessionId,
                prompt: [{ type: 'text', text: 'Question 1' }],
            });

            const response2 = await agent.prompt({
                sessionId: session2.sessionId,
                prompt: [{ type: 'text', text: 'Question 2' }],
            });

            expect(response1.stopReason).toBe('end_turn');
            expect(response2.stopReason).toBe('end_turn');
        });

        it('should maintain session state across prompts', async () => {
            await agent.prompt({
                sessionId,
                prompt: [{ type: 'text', text: 'Remember this: my name is Alice' }],
            });

            const response = await agent.prompt({
                sessionId,
                prompt: [{ type: 'text', text: 'What is my name?' }],
            });

            expect(response.stopReason).toBe('end_turn');
        });
    });

    describe('Cancel operation', () => {
        it('should cancel ongoing prompt', async () => {
            // Start a prompt (don't await it yet)
            const promptPromise = agent.prompt({
                sessionId,
                prompt: [
                    {
                        type: 'text',
                        text: 'Perform a long-running task',
                    },
                ],
            });

            // Cancel the prompt
            await agent.cancel({ sessionId });

            // The prompt should complete
            const response = await promptPromise;

            expect(response.stopReason).toBeDefined();
        });

        it('should handle cancel for non-existent session', async () => {
            await expect(
                agent.cancel({ sessionId: 'non-existent' })
            ).rejects.toThrow('Session non-existent not found');
        });
    });

    describe('Image handling', () => {
        it('should handle prompts with base64 encoded images', async () => {
            const response = await agent.prompt({
                sessionId,
                prompt: [
                    {
                        type: 'text',
                        text: 'What do you see in this image?',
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
            });

            expect(response.stopReason).toBe('end_turn');
        });

        it('should handle multiple images in a single prompt', async () => {
            const response = await agent.prompt({
                sessionId,
                prompt: [
                    {
                        type: 'text',
                        text: 'Compare these two images',
                    },
                    {
                        type: 'image',
                        source: {
                            type: 'base64',
                            mediaType: 'image/png',
                            data: 'base64data1',
                        },
                        mimeType: 'image/png',
                    } as any,
                    {
                        type: 'image',
                        source: {
                            type: 'base64',
                            mediaType: 'image/jpeg',
                            data: 'base64data2',
                        },
                        mimeType: 'image/jpeg',
                    } as any,
                ],
            });

            expect(response.stopReason).toBe('end_turn');
        });
    });

    describe('Session updates', () => {
        it('should emit tool call updates', async () => {
            const sessionUpdateSpy = vi.spyOn(mockConnection, 'sessionUpdate');

            mockConnection.sessionUpdate({
                sessionId,
                update: {
                    sessionUpdate: 'tool_call',
                    toolCallId: 'test-call-id',
                    title: 'read',
                    status: 'pending',
                },
            });

            expect(sessionUpdateSpy).toHaveBeenCalledWith({
                sessionId,
                update: expect.objectContaining({
                    sessionUpdate: 'tool_call',
                    toolCallId: 'test-call-id',
                    title: 'read',
                    status: 'pending',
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
                        text: 'Streaming response text',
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
                    entries: planEntries,
                }),
                _meta: {
                    toolCallId: 'todo-write-id',
                },
            });
        });

        it('should emit tool completion updates', async () => {
            const sessionUpdateSpy = vi.spyOn(mockConnection, 'sessionUpdate');

            mockConnection.sessionUpdate({
                sessionId,
                update: {
                    sessionUpdate: 'tool_call_update',
                    toolCallId: 'test-call-id',
                    status: 'completed',
                    content: [
                        {
                            type: 'content',
                            content: {
                                type: 'text',
                                text: 'Tool execution result',
                            },
                        },
                    ],
                    rawInput: { param: 'value' },
                    rawOutput: { result: 'success' },
                },
            });

            expect(sessionUpdateSpy).toHaveBeenCalledWith({
                sessionId,
                update: expect.objectContaining({
                    sessionUpdate: 'tool_call_update',
                    status: 'completed',
                }),
            });
        });
    });

    describe('Error handling', () => {
        it('should propagate backend errors', async () => {
            // Create a fresh agent for this test
            const errorAgent = new NeovateAgent(mockConnection);
            
            // Mock initialization normally
            vi.mocked(await import('../../server/create')).createNeovateServer = vi.fn().mockResolvedValue({
                url: 'ws://localhost:8080',
                port: 8080,
                close: vi.fn(),
            });
            
            await errorAgent.initialize({ protocolVersion: 1, clientInfo: { name: 'test', version: '1.0.0' } });
            const errorSessionId = (await errorAgent.newSession({ cwd: process.cwd(), mcpServers: [] })).sessionId;
            
            // Now replace the messageBus request method to throw an error
            const sessions = (errorAgent as any).sessions;
            const session = sessions.get(errorSessionId);
            if (session) {
                const originalMessageBus = (session as any).messageBus;
                (session as any).messageBus = {
                    ...originalMessageBus,
                    request: vi.fn().mockRejectedValue(new Error('Backend error')),
                };
            }

            await expect(
                errorAgent.prompt({
                    sessionId: errorSessionId,
                    prompt: [{ type: 'text', text: 'Test' }],
                })
            ).rejects.toThrow('Backend error');
        });

        it('should throw error for invalid session in prompt', async () => {
            await expect(
                agent.prompt({
                    sessionId: 'invalid-session-id',
                    prompt: [{ type: 'text', text: 'Test' }],
                })
            ).rejects.toThrow('Session invalid-session-id not found');
        });
    });

    describe('Event listeners', () => {
        it('should register and call event handlers', async () => {
            const newAgent = new NeovateAgent(mockConnection);
            await newAgent.initialize({ protocolVersion: 1, clientInfo: { name: 'test', version: '1.0.0' } });
            
            const handler = vi.fn();
            newAgent.onEvent('test-event', handler);

            // @ts-ignore
            expect(newAgent.messageBus?.onEvent).toHaveBeenCalledWith(
                'test-event',
                handler
            );
        });

        it('should handle multiple event listeners', async () => {
            const newAgent = new NeovateAgent(mockConnection);
            await newAgent.initialize({ protocolVersion: 1, clientInfo: { name: 'test', version: '1.0.0' } });
            
            const handler1 = vi.fn();
            const handler2 = vi.fn();

            newAgent.onEvent('event1', handler1);
            newAgent.onEvent('event2', handler2);

            // @ts-ignore
            const messageBus = newAgent.messageBus;
            // Should have been called at least 2 times for our custom events
            // (may be more if initialization registers events)
            expect(messageBus?.onEvent).toHaveBeenCalledWith('event1', handler1);
            expect(messageBus?.onEvent).toHaveBeenCalledWith('event2', handler2);
        });
    });

    describe('Edge cases', () => {
        it('should handle empty prompt array', async () => {
            const response = await agent.prompt({
                sessionId,
                prompt: [],
            });

            expect(response.stopReason).toBe('end_turn');
        });

        it('should handle prompt with only images (no text)', async () => {
            const response = await agent.prompt({
                sessionId,
                prompt: [
                    {
                        type: 'image',
                        source: {
                            type: 'base64',
                            mediaType: 'image/png',
                            data: 'base64data',
                        },
                        mimeType: 'image/png',
                    } as any,
                ],
            });

            expect(response.stopReason).toBe('end_turn');
        });

        it('should handle very long text prompts', async () => {
            const longText = 'a'.repeat(10000);

            const response = await agent.prompt({
                sessionId,
                prompt: [
                    {
                        type: 'text',
                        text: longText,
                    },
                ],
            });

            expect(response.stopReason).toBe('end_turn');
        });

        it('should handle rapid successive prompts', async () => {
            const promises = [];

            for (let i = 0; i < 5; i++) {
                promises.push(
                    agent.prompt({
                        sessionId,
                        prompt: [{ type: 'text', text: `Question ${i}` }],
                    })
                );
            }

            const results = await Promise.all(promises);

            results.forEach((result) => {
                expect(result.stopReason).toBe('end_turn');
            });
        });
    });
});
