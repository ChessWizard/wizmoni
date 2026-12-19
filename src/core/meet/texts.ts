import type { Language } from '@/core/languages/model';

export const MEET_TEXT_KEYS = ['meet.reply.failed', 'meet.reply.limit', 'meet.someone'] as const;
export type MeetTextKey = (typeof MEET_TEXT_KEYS)[number];

export const MEET_TEXT: Record<Exclude<Language, 'tr' | 'en'>, Record<MeetTextKey, string>> = {
  de: {
    'meet.reply.failed': 'Entschuldigung, darauf konnte ich gerade nicht antworten.',
    'meet.reply.limit': 'Ich habe mein Antwortlimit für dieses Meeting erreicht; ich schreibe weiter mit.',
    'meet.someone': 'Jemand',
  },
  fr: {
    'meet.reply.failed': "Désolé, je n'ai pas pu répondre à cela pour le moment.",
    'meet.reply.limit': "J'ai atteint ma limite de réponses pour cette réunion ; je continue à prendre des notes.",
    'meet.someone': "Quelqu'un",
  },
  es: {
    'meet.reply.failed': 'Lo siento, ahora mismo no he podido responder a eso.',
    'meet.reply.limit': 'He alcanzado mi límite de respuestas en esta reunión; sigo tomando notas.',
    'meet.someone': 'Alguien',
  },
  it: {
    'meet.reply.failed': 'Mi dispiace, in questo momento non sono riuscito a rispondere.',
    'meet.reply.limit': 'Ho raggiunto il limite di risposte per questa riunione; continuo a prendere appunti.',
    'meet.someone': 'Qualcuno',
  },
  pt: {
    'meet.reply.failed': 'Desculpe, não consegui responder a isso agora.',
    'meet.reply.limit': 'Atingi meu limite de respostas nesta reunião; vou continuar fazendo anotações.',
    'meet.someone': 'Alguém',
  },
  nl: {
    'meet.reply.failed': 'Sorry, daar kon ik nu geen antwoord op geven.',
    'meet.reply.limit': 'Ik heb mijn antwoordlimiet voor deze vergadering bereikt; ik blijf aantekeningen maken.',
    'meet.someone': 'Iemand',
  },
  ru: {
    'meet.reply.failed': 'Извините, сейчас я не смог ответить на этот вопрос.',
    'meet.reply.limit': 'Я исчерпал лимит ответов на этой встрече; продолжаю вести заметки.',
    'meet.someone': 'Кто-то',
  },
  ar: {
    'meet.reply.failed': 'عذرًا، لم أتمكن من الإجابة عن ذلك الآن.',
    'meet.reply.limit': 'لقد بلغت الحد الأقصى للإجابات في هذا الاجتماع، وسأواصل تدوين الملاحظات.',
    'meet.someone': 'شخص ما',
  },
};
