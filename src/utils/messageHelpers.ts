import { Diff, ToolKind } from "@agentclientprotocol/sdk";
import { ApprovalCategory, NormalizedMessage, ToolResultPart, ToolUsePart } from "../client/types/message";


/**
 * Extract tool_use parts from an assistant message
 */
export function extractToolUseParts(message: NormalizedMessage): ToolUsePart[] {
  if (message.role !== 'assistant') {
    return [];
  }

  if (Array.isArray(message.content)) {
    return message.content.filter(
      (part) => part.type === 'tool_use',
    ) as ToolUsePart[];
  }

  return [];
}

/**
 * Extract tool_result parts from a message
 */
export function extractToolResultParts(
  message: NormalizedMessage,
): ToolResultPart[] {
  if (message.role === 'tool' && Array.isArray(message.content)) {
    // Handle ToolMessage2 format (role: 'tool')
    return message.content.map((part: any) => ({
      type: 'tool_result',
      id: part.toolCallId,
      name: part.toolName,
      input: part.input,
      result: part.result,
    }));
  }

  if (message.role === 'user' && Array.isArray(message.content)) {
    // Handle ToolMessage format (role: 'user' with tool_result parts)
    return message.content.filter(
      (part) => part.type === 'tool_result',
    ) as ToolResultPart[];
  }

  return [];
}


/**
 * Extract text from tool result
 */
export function getResultText(result: any): string {
  if (typeof result.returnDisplay === 'string') {
    return result.returnDisplay;
  }

  if (typeof result.llmContent === 'string') {
    return result.llmContent;
  }

  if (Array.isArray(result.llmContent)) {
    return result.llmContent
      .filter((part: any) => part.type === 'text')
      .map((part: any) => part.text)
      .join('\n');
  }

  return JSON.stringify(result, null, 2);
}


/**
 * Extract text from tool result
 */
export function getDiffText(result: ToolResultPart): Diff | void {
  if (result.name === 'write') {
    if (result.result?.returnDisplay
      && typeof result.result.returnDisplay === 'object'
      && result.result.returnDisplay.type === 'diff_viewer') {

      const { newContent, originalContent } = result.result.returnDisplay ?? {};

      let newText: string = '';
      let oldText: string = '';

      if (typeof newContent !== 'string') {
        newText = result.input?.[newContent.inputKey];
      } else {
        newText = newContent;
      }
      if (typeof originalContent !== 'string') {
        oldText = result.input?.[originalContent.inputKey];
      } else {
        oldText = originalContent;
      }

      return {
        path: result.result.returnDisplay?.absoluteFilePath || result.result.returnDisplay?.filePath || '',
        newText,
        oldText
      };
    }
  }

}

export function coverKind(category?: ApprovalCategory): ToolKind {
  switch (category) {
    case 'read': return 'read';
    case 'write': return 'edit';
    case 'command': return 'execute';
    case 'network': return 'search'
    default: return 'read';
  }
}


export function isSlashCommand(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) return false;
  if (trimmed === '/') return false;
  if (trimmed.startsWith('/*')) return false;
  const match = trimmed.match(/^\S+/);
  const commandPart = match ? match[0] : '';
  return commandPart !== '' && !isFilePath(commandPart);
}

function isFilePath(input: string): boolean {
  // If the string starts with '/' and contains another '/', we consider it a file path.
  // This reliably identifies paths like '/path/to/file' while avoiding
  // misclassifying single-segment commands like '/help' or '/agent.run'.
  return input.startsWith('/') && input.indexOf('/', 1) !== -1;
}

export function parseSlashCommand(input: string): {
  command: string;
  args: string;
} {
  const trimmed = input.trim();
  const spaceIndex = trimmed.indexOf(' ');
  const newlineIndex = trimmed.indexOf('\n');
  let separatorIndex: number;
  if (spaceIndex === -1 && newlineIndex === -1) {
    separatorIndex = -1;
  } else if (spaceIndex === -1) {
    separatorIndex = newlineIndex;
  } else if (newlineIndex === -1) {
    separatorIndex = spaceIndex;
  } else {
    separatorIndex = Math.min(spaceIndex, newlineIndex);
  }
  if (separatorIndex === -1) {
    return {
      command: trimmed.slice(1),
      args: '',
    };
  }
  return {
    command: trimmed.slice(1, separatorIndex),
    args: trimmed.slice(separatorIndex + 1).trim(),
  };
}

export function safeParseJson(json: string) {
  try {
    return JSON.parse(json);
  } catch (_error) {
    return {};
  }
}
