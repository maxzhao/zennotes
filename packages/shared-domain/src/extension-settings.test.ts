import { describe, expect, it } from 'vitest'
import type { ExtensionSettingField } from '@zennotes/bridge-contract/extensions'
import {
  collectExtensionGlobalOnlyKeys,
  extensionSettingPrefKey,
  isValidExtensionSettingKey,
  localizedSettingText,
  resolveExtensionSetting,
  resolveExtensionSettingScope,
} from './extension-settings'

describe('extension-settings helpers', () => {
  it('builds and validates flat ext.<name>.<key> keys', () => {
    expect(extensionSettingPrefKey('signal-radar', 'leadsCardSize')).toBe(
      'ext.signal-radar.leadsCardSize',
    )
    expect(isValidExtensionSettingKey('ext.signal-radar.leadsCardSize')).toBe(true)
    expect(isValidExtensionSettingKey('ext.signal-radar.nested.flag_1')).toBe(true)
    expect(isValidExtensionSettingKey('signal-radar.leadsCardSize')).toBe(false)
    expect(isValidExtensionSettingKey('ext.BadName.flag')).toBe(false)
  })

  it('validates boolean, select, string, text, and json fields with default fallback', () => {
    const boolField: ExtensionSettingField = {
      key: 'compact',
      type: 'boolean',
      title: 'Compact',
      default: true,
    }
    expect(resolveExtensionSetting(boolField, false)).toBe(false)
    expect(resolveExtensionSetting(boolField, 'false')).toBe(true)

    const selectField: ExtensionSettingField = {
      key: 'view',
      type: 'select',
      title: 'View',
      default: 'list',
      options: [
        { value: 'list', label: 'List' },
        { value: 'card', label: 'Card' },
      ],
    }
    expect(resolveExtensionSetting(selectField, 'card')).toBe('card')
    expect(resolveExtensionSetting(selectField, 'grid')).toBe('list')
    expect(resolveExtensionSetting(selectField, 123)).toBe('list')

    const strField: ExtensionSettingField = {
      key: 'prefix',
      type: 'string',
      title: 'Prefix',
      default: 'def',
      max_length: 4,
    }
    expect(resolveExtensionSetting(strField, 'abcdef')).toBe('abcd')
    expect(resolveExtensionSetting(strField, null)).toBe('def')

    const jsonField: ExtensionSettingField = {
      key: 'layout',
      type: 'json',
      title: 'Layout',
      default: { cols: 2 },
    }
    expect(resolveExtensionSetting(jsonField, { cols: 3 })).toEqual({ cols: 3 })
    expect(resolveExtensionSetting(jsonField, ['bad'])).toEqual({ cols: 2 })
  })

  it('clamps number/range fields and aligns to step and integer constraints', () => {
    const rangeField: ExtensionSettingField = {
      key: 'leadsCardSize',
      type: 'range',
      title: 'Size',
      default: 340,
      min: 260,
      max: 560,
      step: 20,
      unit: 'px',
    }
    expect(resolveExtensionSetting(rangeField, 100)).toBe(260)
    expect(resolveExtensionSetting(rangeField, 900)).toBe(560)
    expect(resolveExtensionSetting(rangeField, 351)).toBe(360)
    expect(resolveExtensionSetting(rangeField, Number.NaN)).toBe(340)

    const decimalField: ExtensionSettingField = {
      key: 'ratio',
      type: 'number',
      title: 'Ratio',
      default: 1.0,
      min: 0.5,
      max: 2.0,
      step: 0.25,
    }
    expect(resolveExtensionSetting(decimalField, 1.13)).toBe(1.25)

    const intField: ExtensionSettingField = {
      key: 'count',
      type: 'number',
      title: 'Count',
      default: 5,
      min: 1,
      max: 10,
      integer: true,
    }
    expect(resolveExtensionSetting(intField, 3.7)).toBe(4)
  })

  it('resolves effective scope and globalOnly keys', () => {
    expect(resolveExtensionSettingScope('singleton', 'both', 'project', 'project')).toBe('global')
    expect(resolveExtensionSettingScope('project', 'global', 'project', 'project')).toBe('global')
    expect(resolveExtensionSettingScope('project', 'project', 'global', 'global')).toBe('project')
    expect(resolveExtensionSettingScope('project', 'both', undefined, 'project')).toBe('project')
    expect(resolveExtensionSettingScope('project', 'both', 'global', 'project')).toBe('global')

    expect(
      collectExtensionGlobalOnlyKeys([
        {
          name: 'singleton-ext',
          scope: 'singleton',
          settings: {
            fields: [{ key: 'a', type: 'boolean', title: 'A', default: false }],
          },
        },
        {
          name: 'proj-ext',
          scope: 'project',
          settings: {
            fields: [
              { key: 'g', type: 'boolean', title: 'G', default: false, scope: 'global' },
              { key: 'b', type: 'boolean', title: 'B', default: false, scope: 'both' },
            ],
          },
        },
      ]),
    ).toEqual(['ext.singleton-ext.a', 'ext.proj-ext.g'])
  })

  it('selects localized labels with language prefix fallback', () => {
    expect(localizedSettingText('Fallback', { 'zh-CN': '中文', 'en-US': 'English' }, 'zh-CN')).toBe(
      '中文',
    )
    expect(localizedSettingText('Fallback', { zh: '简体中文' }, 'zh-CN')).toBe('简体中文')
    expect(localizedSettingText('Fallback', undefined, 'en-US')).toBe('Fallback')
  })
})
