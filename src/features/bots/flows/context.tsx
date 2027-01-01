'use client';

import type { ReactNode } from 'react';
import { createContext, useContext } from 'react';
import type { FlowDefinition, FlowStep } from '@/core/botflow/model';
import type { FlowSetup, OtherFlow } from '@/services/bots/flow-views';
import type { TemplateLists } from '../templates/use-templates';

export interface FlowEditing {
  botId: string;
  flowId: string;
  definition: FlowDefinition;
  flows: OtherFlow[];
  secrets: string[];
  variables: string[];
  borrowed: ReadonlyMap<string, string>;
  setup: FlowSetup;
  templates: TemplateLists;
  askTemplates(): void;
  define(change: (definition: FlowDefinition) => FlowDefinition, tag?: string | null): void;
  openStep(id: string): void;
  createFor(step: string, exit: string): void;
  openSecrets(): void;
}

const EditingContext = createContext<FlowEditing | null>(null);

export function EditingProvider({ value, children }: { value: FlowEditing; children: ReactNode }) {
  return <EditingContext.Provider value={value}>{children}</EditingContext.Provider>;
}

export function useEditing(): FlowEditing {
  const value = useContext(EditingContext);
  if (!value) throw new Error('No flow is open.');
  return value;
}

export type StepChange<S extends FlowStep = FlowStep> = (change: Partial<S>, tag?: string) => void;
