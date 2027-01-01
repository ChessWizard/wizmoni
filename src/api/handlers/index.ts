import type { Handlers } from '../context';
import { botHandlers } from './bots';
import { channelHandlers } from './channels';
import { chatHandlers, sessionHandlers } from './chat';
import { conversationHandlers } from './conversations';
import { eventHandlers } from './events';
import { storageHandlers } from './storage';

export const HANDLERS: Handlers = { ...botHandlers, ...sessionHandlers, ...conversationHandlers, ...storageHandlers, ...channelHandlers, ...eventHandlers, ...chatHandlers };
