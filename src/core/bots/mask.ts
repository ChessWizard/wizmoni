import { maskSecrets } from '../files/model';

const CARD = /(?<![\d•])(?:\d[ -]?){12,18}\d(?!\d)/g;
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/gi;
const NATIONAL = /(?<![\d+])[1-9]\d{10}(?!\d)/g;
const SOCIAL = /(?<![\d-])\d{3}-\d{2}-(\d{4})(?![\d-])/g;
const PASSWORD = /(?<!\p{L})((?:password|passcode|passwort|kennwort|parola(?:m|n|s\u0131)?|\u015fifre(?:m|n|si)?|sifre(?:m|n|si)?|mot de passe|contrase\u00f1a|senha|wachtwoord)\s*(?:[:=]|is|ist|es|est)\s*)(\S+)/giu;

export function isCardNumber(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19 || !/^[2-6]/.test(digits) || /^(\d)\1+$/.test(digits)) return false;
  const sum = [...digits].reverse().reduce((total, digit, index) => {
    const value = Number(digit) * (index % 2 ? 2 : 1);
    return total + (value > 9 ? value - 9 : value);
  }, 0);
  return sum % 10 === 0;
}

export function isIban(value: string): boolean {
  const plain = value.replace(/ /g, '').toUpperCase();
  if (plain.length < 15 || plain.length > 34) return false;
  const digits = `${plain.slice(4)}${plain.slice(0, 4)}`.replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55));
  return [...digits].reduce((rest, digit) => (rest * 10 + Number(digit)) % 97, 0) === 1;
}

export function isNationalId(digits: string): boolean {
  const list = [...digits].map(Number);
  const odd = list[0] + list[2] + list[4] + list[6] + list[8];
  const even = list[1] + list[3] + list[5] + list[7];
  return (((odd * 7 - even) % 10) + 10) % 10 === list[9] && list.slice(0, 10).reduce((sum, digit) => sum + digit, 0) % 10 === list[10];
}

export function maskPersonal(text: string): string {
  return maskSecrets(text, 'message.txt')
    .text.replace(PASSWORD, '$1••••••')
    .replace(IBAN, (found) => (isIban(found) ? `${found.slice(0, 2)}•• •••• ${found.replace(/ /g, '').slice(-4)}` : found))
    .replace(CARD, (found) => {
      const digits = found.replace(/\D/g, '');
      return isCardNumber(digits) ? `•••• •••• •••• ${digits.slice(-4)}` : found;
    })
    .replace(SOCIAL, '•••-••-$1')
    .replace(NATIONAL, (found) => (isNationalId(found) ? `•••••••••${found.slice(-2)}` : found));
}

const TECHNICAL = new Set(['id', 'actionId', 'actions', 'channel', 'deliveryAt', 'event', 'files', 'from', 'model', 'page', 'phone', 'phone_id', 'role', 'slackUser', 'sources', 'tools', 'type', 'url', 'userId']);

function maskValue(value: unknown): unknown {
  if (typeof value === 'string') return maskPersonal(value);
  if (Array.isArray(value)) return value.map(maskValue);
  return value && typeof value === 'object' ? maskMeta(value) : value;
}

export function maskMeta<T extends object>(meta: T): T {
  return Object.fromEntries(Object.entries(meta).map(([key, value]) => [key, TECHNICAL.has(key) ? value : maskValue(value)])) as T;
}
