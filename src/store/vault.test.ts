import { describe, expect, it } from 'vitest'
import { emptyState } from '../types'
import { Vault } from './vault'
import type { VaultStore } from './vault'

const memory = (): VaultStore & { text: string | null } => {
  const m = { text: null as string | null, read: async () => m.text, write: async (t: string) => { m.text = t } }
  return m
}

describe('Vault', () => {
  it('stores only ciphertext and needs the right passcode', async () => {
    const store = memory()
    const s = { ...emptyState(), pdfPasswords: ['secret-pdf-pw'] }
    await new Vault(store).create('correct horse', s)
    expect(store.text).not.toContain('secret-pdf-pw')

    const v = new Vault(store)
    expect(await v.load()).toBe(true)
    await expect(v.unlock('wrong pass')).rejects.toThrow('Wrong passcode')
    expect((await v.unlock('correct horse')).pdfPasswords).toEqual(['secret-pdf-pw'])
  }, 20_000)

  it('reports an empty store', async () => {
    expect(await new Vault(memory()).load()).toBe(false)
  })
})
