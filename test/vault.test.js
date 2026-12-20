import test from 'node:test'
import assert from 'node:assert/strict'
import { seal, unlock, parseLogin } from '../vault.js'

const password = 'long test password for notes'
const token = 'github_pat_TEST_ONLY'

test('a Notes login can be transferred and unlocked without storing plaintext', async () => {
  const login = await seal(token, password)
  assert.equal(login.includes(token), false)
  assert.equal(login.includes(password), false)
  assert.equal(await unlock(login, password), token)
  assert.notEqual(await seal(token, password), login)
})

test('incorrect passwords and altered login files are rejected', async () => {
  const login = await seal(token, password)
  await assert.rejects(unlock(login, 'incorrect password'), /Incorrect/)
  const altered = login.slice(0, -8) + (login.at(-8) === 'A' ? 'B' : 'A') + login.slice(-7)
  await assert.rejects(unlock(altered, password), /damaged/)
  assert.throws(() => parseLogin('not a login file'))
  assert.throws(() => parseLogin(login.repeat(20)))
})

test('setup requires a separate password and a fine-grained token', async () => {
  await assert.rejects(seal(token, 'short'), /12 characters/)
  await assert.rejects(seal(token, token), /separate/)
  await assert.rejects(seal('invalid', password), /fine-grained/)
})
