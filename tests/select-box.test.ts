import { createElement as h, Fragment } from 'react';
import { describe, expect, it } from 'vitest';
import { SEARCH_FROM, choicesOf, filterChoices, foldText, textOf } from '@/shared/ui/select-box';

describe('reading the options of a select box', () => {
  it('reads options, groups, fragments and labels made of several parts', () => {
    const children = [
      h('option', { key: 'a', value: '' }, 'Choose…'),
      h('optgroup', { key: 'b', label: 'Branches' }, h('option', { value: 'main' }, 'main', ' · default'), h('option', { value: 'develop' }, 'develop')),
      h(Fragment, { key: 'c' }, h('optgroup', { label: 'Tags', disabled: true }, h('option', { value: 'v1.0.0' }, 'v1.0.0'))),
      null,
      false,
      h('option', { key: 'd', value: 3 }, 3),
      h('option', { key: 'e' }, 'no value'),
    ];
    expect(choicesOf(children)).toEqual([
      { value: '', label: 'Choose…', group: null, disabled: false },
      { value: 'main', label: 'main · default', group: 'Branches', disabled: false },
      { value: 'develop', label: 'develop', group: 'Branches', disabled: false },
      { value: 'v1.0.0', label: 'v1.0.0', group: 'Tags', disabled: true },
      { value: '3', label: '3', group: null, disabled: false },
      { value: 'no value', label: 'no value', group: null, disabled: false },
    ]);
    expect(textOf(['a', 1, null, h('b', null, 'c')])).toBe('a1c');
  });

  it('searches labels, values and groups by every word, ignoring case, dotted and dotless i and accents', () => {
    const choices = choicesOf([h('option', { key: 1, value: 'id-1' }, 'İstanbul API'), h('option', { key: 2, value: 'develop' }, 'develop'), h('optgroup', { key: 3, label: 'Tags' }, h('option', { value: 'v2' }, 'v2'))]);
    expect(filterChoices(choices, 'istanbul').map((item) => item.value)).toEqual(['id-1']);
    expect(filterChoices(choices, 'api id-1').map((item) => item.value)).toEqual(['id-1']);
    expect(filterChoices(choices, 'İSTANBUL').map((item) => item.value)).toEqual(['id-1']);
    expect(foldText('Çalışan IŞIK')).toBe('calisan isik');
    expect(filterChoices(choices, 'tags').map((item) => item.value)).toEqual(['v2']);
    expect(filterChoices(choices, '  ')).toHaveLength(3);
    expect(filterChoices(choices, 'nothing')).toEqual([]);
  });

  it('offers a search box only for long lists', () => {
    expect(SEARCH_FROM).toBe(8);
  });
});
