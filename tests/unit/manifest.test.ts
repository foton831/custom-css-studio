import { expect, test } from 'vitest'
import manifest from '../../public/manifest.json'

test('host access is optional and toolbar opens the panel without a popup', () => {
  expect(manifest.optional_host_permissions).toEqual(['http://*/*', 'https://*/*'])
  expect(manifest).not.toHaveProperty('host_permissions')
  expect(manifest.action).not.toHaveProperty('default_popup')
  expect(manifest.permissions).not.toContain('tabs')
})
