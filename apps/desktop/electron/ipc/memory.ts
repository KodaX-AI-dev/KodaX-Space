import { registerChannel } from './register.js';
import { memoryNotesService } from '../memory/memory-service.js';

export function registerMemoryChannels(): void {
  registerChannel('memory.list', (input) => memoryNotesService.list(input));
  registerChannel('memory.get', (input) => memoryNotesService.get(input));
  registerChannel('memory.approve', (input) => memoryNotesService.approve(input));
  registerChannel('memory.forget', (input) => memoryNotesService.forget(input));
}
