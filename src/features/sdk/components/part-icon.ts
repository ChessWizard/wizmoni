import type { SdkPart } from '@/core/sdk/manifest';
import type { IconName } from '@/shared/ui/icons';
import { isIconName } from '@/shared/ui/icons';

const KIND: Record<SdkPart['kind'], IconName> = { widget: 'browser', headless: 'palette', server: 'server' };

export const signOf = (name: string | undefined, usual: IconName): IconName => (name && isIconName(name) ? name : usual);
export const partIcon = (part: Pick<SdkPart, 'icon' | 'kind'>): IconName => signOf(part.icon, KIND[part.kind]);
export const sectionIcon = (section: { icon?: string }): IconName => signOf(section.icon, 'sdk');
