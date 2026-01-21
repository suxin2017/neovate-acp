import { describe, it, expect } from 'vitest';
import {
    extractToolUseParts,
    extractToolResultParts,
    getResultText,
    getDiffText,
    coverKind,
} from '../../utils/messageHelpers';
import type { NormalizedMessage, ToolUsePart, ToolResultPart, DiffViewerReturnDisplay } from '../../client/types/message';

describe('messageHelpers', () => {
    describe('extractToolUseParts', () => {
        it('should extract tool_use parts from assistant message', () => {
            const message: NormalizedMessage = {
                role: 'assistant',
                content: [
                    {
                        type: 'text',
                        text: 'I will read the file',
                    },
                    {
                        type: 'tool_use',
                        callId: 'call-123',
                        name: 'read',
                        input: { file_path: '/path/to/file.txt' },
                    },
                    {
                        type: 'tool_use',
                        callId: 'call-456',
                        name: 'write',
                        input: { file_path: '/path/to/output.txt', content: 'test' },
                    },
                ],
            } as NormalizedMessage;

            const toolUses = extractToolUseParts(message);

            expect(toolUses).toHaveLength(2);
            expect(toolUses[0]).toEqual({
                type: 'tool_use',
                callId: 'call-123',
                name: 'read',
                input: { file_path: '/path/to/file.txt' },
            });
            expect(toolUses[1]).toEqual({
                type: 'tool_use',
                callId: 'call-456',
                name: 'write',
                input: { file_path: '/path/to/output.txt', content: 'test' },
            });
        });

        it('should return empty array for non-assistant messages', () => {
            const message: NormalizedMessage = {
                role: 'user',
                content: [
                    {
                        type: 'text',
                        text: 'Hello',
                    },
                ],
            } as NormalizedMessage;

            const toolUses = extractToolUseParts(message);

            expect(toolUses).toEqual([]);
        });

        it('should return empty array for messages with no tool_use parts', () => {
            const message: NormalizedMessage = {
                role: 'assistant',
                content: [
                    {
                        type: 'text',
                        text: 'Just text content',
                    },
                ],
            } as NormalizedMessage;

            const toolUses = extractToolUseParts(message);

            expect(toolUses).toEqual([]);
        });

        it('should handle non-array content', () => {
            const message: NormalizedMessage = {
                role: 'assistant',
                content: 'Just a string',
            } as any;

            const toolUses = extractToolUseParts(message);

            expect(toolUses).toEqual([]);
        });
    });

    describe('extractToolResultParts', () => {
        it('should extract tool_result from tool role messages', () => {
            const message: NormalizedMessage = {
                role: 'tool',
                content: [
                    {
                        toolCallId: 'call-123',
                        toolName: 'read',
                        input: { file_path: '/path/to/file.txt' },
                        result: { content: 'file content' },
                    },
                ],
            } as any;

            const toolResults = extractToolResultParts(message);

            expect(toolResults).toHaveLength(1);
            expect(toolResults[0]).toEqual({
                type: 'tool_result',
                id: 'call-123',
                name: 'read',
                input: { file_path: '/path/to/file.txt' },
                result: { content: 'file content' },
            });
        });

        it('should extract tool_result from user role messages', () => {
            const message = {
                role: 'user' as const,
                content: [
                    {
                        type: 'tool_result' as const,
                        id: 'call-123',
                        name: 'bash',
                        input: { command: 'ls' },
                        result: { llmContent: 'file1.txt\nfile2.txt' },
                    },
                ],
            } as unknown as NormalizedMessage;

            const toolResults = extractToolResultParts(message);

            expect(toolResults).toHaveLength(1);
            expect(toolResults[0]).toMatchObject({
                type: 'tool_result',
                id: 'call-123',
                name: 'bash',
            });
        });

        it('should return empty array for other role messages', () => {
            const message: NormalizedMessage = {
                role: 'assistant',
                content: [
                    {
                        type: 'text',
                        text: 'Hello',
                    },
                ],
            } as NormalizedMessage;

            const toolResults = extractToolResultParts(message);

            expect(toolResults).toEqual([]);
        });

        it('should handle multiple tool results', () => {
            const message: NormalizedMessage = {
                role: 'tool',
                content: [
                    {
                        toolCallId: 'call-1',
                        toolName: 'read',
                        input: {},
                        result: {},
                    },
                    {
                        toolCallId: 'call-2',
                        toolName: 'write',
                        input: {},
                        result: {},
                    },
                ],
            } as any;

            const toolResults = extractToolResultParts(message);

            expect(toolResults).toHaveLength(2);
        });
    });

    describe('getResultText', () => {
        it('should extract text from returnDisplay string', () => {
            const result = {
                returnDisplay: 'This is the display text',
            };

            const text = getResultText(result);

            expect(text).toBe('This is the display text');
        });

        it('should extract text from llmContent string', () => {
            const result = {
                llmContent: 'This is the LLM content',
            };

            const text = getResultText(result);

            expect(text).toBe('This is the LLM content');
        });

        it('should extract text from llmContent array', () => {
            const result = {
                llmContent: [
                    {
                        type: 'text' as const,
                        text: 'First line',
                    },
                    {
                        type: 'text' as const,
                        text: 'Second line',
                    },
                ],
            };

            const text = getResultText(result);

            expect(text).toBe('First line\nSecond line');
        });

        it('should filter out non-text content from llmContent array', () => {
            const result = {
                llmContent: [
                    {
                        type: 'text' as const,
                        text: 'Text content',
                    },
                    {
                        type: 'image' as const,
                        data: 'base64data',
                        mimeType: 'image/png',
                    },
                    {
                        type: 'text' as const,
                        text: 'More text',
                    },
                ],
            };

            const text = getResultText(result);

            expect(text).toBe('Text content\nMore text');
        });

        it('should return JSON string for other result types', () => {
            const result = {
                status: 'success',
                data: { foo: 'bar' },
            };

            const text = getResultText(result);

            expect(text).toBe(JSON.stringify(result, null, 2));
        });

        it('should handle empty result', () => {
            const result = {};

            const text = getResultText(result);

            expect(text).toBe('{}');
        });
    });

    describe('getDiffText', () => {
        it('should extract diff from write tool result with diff_viewer', () => {
            const toolResult: ToolResultPart = {
                type: 'tool_result',
                id: 'call-123',
                name: 'write',
                input: {
                    file_path: '/path/to/file.txt',
                    content: 'new content',
                },
                result: {
                    returnDisplay: {
                        type: 'diff_viewer',
                        absoluteFilePath: '/path/to/file.txt',
                        newContent: {
                            inputKey: 'content',
                        },
                        originalContent: 'old content',
                    } as DiffViewerReturnDisplay,
                },
            };

            const diff = getDiffText(toolResult);

            expect(diff).toEqual({
                path: '/path/to/file.txt',
                newText: 'new content',
                oldText: 'old content',
            });
        });

        it('should handle string newContent and originalContent', () => {
            const toolResult: ToolResultPart = {
                type: 'tool_result',
                id: 'call-123',
                name: 'write',
                input: {},
                result: {
                    returnDisplay: {
                        type: 'diff_viewer',
                        absoluteFilePath: '/path/to/file.txt',
                        newContent: 'direct new content',
                        originalContent: 'direct old content',
                    } as DiffViewerReturnDisplay,
                },
            };

            const diff = getDiffText(toolResult);

            expect(diff).toEqual({
                path: '/path/to/file.txt',
                newText: 'direct new content',
                oldText: 'direct old content',
            });
        });

        it('should return undefined for non-write tools', () => {
            const toolResult: ToolResultPart = {
                type: 'tool_result',
                id: 'call-123',
                name: 'read',
                input: {},
                result: {},
            };

            const diff = getDiffText(toolResult);

            expect(diff).toBeUndefined();
        });

        it('should return undefined for write tool without diff_viewer', () => {
            const toolResult: ToolResultPart = {
                type: 'tool_result',
                id: 'call-123',
                name: 'write',
                input: {},
                result: {
                    returnDisplay: 'File written successfully',
                },
            };

            const diff = getDiffText(toolResult);

            expect(diff).toBeUndefined();
        });

        it('should handle inputKey references', () => {
            const toolResult: ToolResultPart = {
                type: 'tool_result',
                id: 'call-123',
                name: 'write',
                input: {
                    newData: 'new file content',
                    oldData: 'old file content',
                },
                result: {
                    returnDisplay: {
                        type: 'diff_viewer',
                        absoluteFilePath: '/path/to/file.txt',
                        newContent: {
                            inputKey: 'newData',
                        },
                        originalContent: {
                            inputKey: 'oldData',
                        },
                    } as DiffViewerReturnDisplay,
                },
            };

            const diff = getDiffText(toolResult);

            expect(diff).toEqual({
                path: '/path/to/file.txt',
                newText: 'new file content',
                oldText: 'old file content',
            });
        });
    });

    describe('coverKind', () => {
        it('should convert read category to read kind', () => {
            expect(coverKind('read')).toBe('read');
        });

        it('should convert write category to edit kind', () => {
            expect(coverKind('write')).toBe('edit');
        });

        it('should convert command category to execute kind', () => {
            expect(coverKind('command')).toBe('execute');
        });

        it('should convert network category to search kind', () => {
            expect(coverKind('network')).toBe('search');
        });

        it('should default to read for undefined category', () => {
            expect(coverKind(undefined)).toBe('read');
        });

        it('should default to read for unknown category', () => {
            expect(coverKind('unknown' as any)).toBe('read');
        });
    });
});
