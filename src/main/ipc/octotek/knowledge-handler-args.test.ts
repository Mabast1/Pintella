import { describe, expect, it } from 'vitest'
import {
  filePathArg,
  grantTargetArg,
  idArg,
  levelArg,
  listOptionsArg,
  nameArg,
  queryArg,
  scopeArg,
  uploadTargetArg
} from './knowledge-handler-args'

const ID = '3f2b8c1e-9a4d-4e6f-8b2a-1c5d7e9f0a3b'
const OTHER = '7a1c4e2b-5d3f-4a8c-9e6b-2f0d8c4a6e1b'

describe('knowledge IPC arguments', () => {
  it('accepts only the two scopes and UUID ids', () => {
    expect(scopeArg('organization')).toBe('organization')
    expect(scopeArg('private')).toBe('private')
    expect(scopeArg('everyone')).toBeNull()
    expect(idArg(ID)).toBe(ID)
    expect(idArg(`${ID}/../access`)).toBeNull()
    expect(idArg('')).toBeNull()
    expect(idArg({ toString: () => ID })).toBeNull()
  })

  it('refuses names that are empty, too long, multi-line or paths', () => {
    expect(nameArg('  Handbook 2026.pdf ')).toBe('Handbook 2026.pdf')
    expect(nameArg('   ')).toBeNull()
    expect(nameArg('a'.repeat(201))).toBeNull()
    expect(nameArg('one\ntwo')).toBeNull()
    expect(nameArg('../secrets')).toBeNull()
    expect(nameArg('a\\b')).toBeNull()
    expect(nameArg('..')).toBeNull()
  })

  it('takes levels and grant targets only from the known set', () => {
    expect(levelArg('manager')).toBe('manager')
    expect(levelArg('owner')).toBeNull()
    expect(grantTargetArg({ principalType: 'everyone', principalId: ID })).toEqual({
      principalType: 'everyone',
      principalId: null
    })
    expect(grantTargetArg({ principalType: 'user', principalId: ID })).toEqual({
      principalType: 'user',
      principalId: ID
    })
    expect(grantTargetArg({ principalType: 'user', principalId: null })).toBeNull()
    expect(grantTargetArg({ principalType: 'group', principalId: ID })).toEqual({
      principalType: 'group',
      principalId: ID
    })
    expect(grantTargetArg({ principalType: 'group', principalId: null })).toBeNull()
    expect(grantTargetArg({ principalType: 'role', principalId: ID })).toBeNull()
  })

  it('needs exactly one upload target and an absolute path', () => {
    expect(uploadTargetArg({ parentId: ID })).toEqual({ parentId: ID })
    expect(uploadTargetArg({ itemId: ID })).toEqual({ itemId: ID })
    expect(uploadTargetArg({ parentId: ID, itemId: OTHER })).toBeNull()
    expect(uploadTargetArg({ parentId: 'root' })).toBeNull()
    expect(filePathArg('notes.txt')).toBeNull()
    expect(filePathArg('../../etc/passwd')).toBeNull()
    expect(filePathArg(`${process.cwd()}\u0000.txt`)).toBeNull()
    expect(filePathArg(process.cwd())).toBe(process.cwd())
  })

  it('bounds searches and reads list options strictly', () => {
    expect(queryArg('  parental leave ')).toBe('parental leave')
    expect(queryArg('')).toBeNull()
    expect(queryArg('x'.repeat(501))).toBeNull()
    expect(listOptionsArg({ parentId: null })).toEqual({ parentId: null, trashed: false })
    expect(listOptionsArg({ parentId: ID, trashed: true })).toEqual({ parentId: ID, trashed: true })
    expect(listOptionsArg({ parentId: 'x' })).toBeNull()
    expect(listOptionsArg(null)).toBeNull()
  })
})
