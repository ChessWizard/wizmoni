export const PRODUCT_TABS = ['releases', 'installations', 'plans', 'keys', 'settings'] as const;
export type ProductTab = (typeof PRODUCT_TABS)[number];
