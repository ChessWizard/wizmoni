import type { Language } from '../languages/model';

export interface DesignSiteText {
  popular: string;
  recent: string;
  faq: string;
  links: string;
  articles: string;
  articlesOne: string;
  theme: string;
}

export const DESIGN_SITE_TEXT: Record<Language, DesignSiteText> = {
  en: { popular: 'Popular articles', recent: 'Recently updated', faq: 'Frequently asked questions', links: 'Useful links', articles: '{count} articles', articlesOne: '1 article', theme: 'Colour theme' },
  tr: { popular: 'Popüler makaleler', recent: 'Son güncellenenler', faq: 'Sık sorulan sorular', links: 'Faydalı bağlantılar', articles: '{count} makale', articlesOne: '1 makale', theme: 'Renk teması' },
  de: { popular: 'Beliebte Artikel', recent: 'Zuletzt aktualisiert', faq: 'Häufig gestellte Fragen', links: 'Nützliche Links', articles: '{count} Artikel', articlesOne: '1 Artikel', theme: 'Farbschema' },
  fr: { popular: 'Articles populaires', recent: 'Mis à jour récemment', faq: 'Questions fréquentes', links: 'Liens utiles', articles: '{count} articles', articlesOne: '1 article', theme: 'Thème de couleur' },
  es: { popular: 'Artículos populares', recent: 'Actualizados recientemente', faq: 'Preguntas frecuentes', links: 'Enlaces útiles', articles: '{count} artículos', articlesOne: '1 artículo', theme: 'Tema de color' },
  it: { popular: 'Articoli popolari', recent: 'Aggiornati di recente', faq: 'Domande frequenti', links: 'Link utili', articles: '{count} articoli', articlesOne: '1 articolo', theme: 'Tema colore' },
  pt: { popular: 'Artigos populares', recent: 'Atualizados recentemente', faq: 'Perguntas frequentes', links: 'Links úteis', articles: '{count} artigos', articlesOne: '1 artigo', theme: 'Tema de cores' },
  nl: { popular: 'Populaire artikelen', recent: 'Recent bijgewerkt', faq: 'Veelgestelde vragen', links: 'Handige links', articles: '{count} artikelen', articlesOne: '1 artikel', theme: 'Kleurthema' },
  ru: { popular: 'Популярные статьи', recent: 'Недавно обновлённые', faq: 'Частые вопросы', links: 'Полезные ссылки', articles: 'Статей: {count}', articlesOne: '1 статья', theme: 'Цветовая тема' },
  ar: { popular: 'المقالات الشائعة', recent: 'المحدّثة مؤخرًا', faq: 'الأسئلة الشائعة', links: 'روابط مفيدة', articles: '{count} مقالات', articlesOne: 'مقالة واحدة', theme: 'سمة الألوان' },
};

export function designSiteText(language: string): DesignSiteText {
  return DESIGN_SITE_TEXT[language as Language] ?? DESIGN_SITE_TEXT.en;
}

export function articleCount(language: string, count: number, locale = 'en'): string {
  const text = designSiteText(language);
  if (count === 1) return text.articlesOne;
  return text.articles.replace('{count}', new Intl.NumberFormat(locale).format(count));
}
