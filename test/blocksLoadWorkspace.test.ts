import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as Blockly from 'blockly/core'
import 'blockly/blocks'
import { generateProgram } from '../src/renderer/src/lib/blocks/generator'
import { loadWorkspace } from '../src/renderer/src/lib/blocks/load-workspace'
import { ensureBlocklyLocale } from '../src/renderer/src/lib/blocks/locale'
import { installCorePalette } from '../src/renderer/src/lib/blocks/palette'
import { pythonToBlocks } from '../src/renderer/src/lib/blocks/python-to-blocks'
import { installBlockDefinitions, resetBlockRegistry } from '../src/renderer/src/lib/blocks/registry'

const STOCK = 'Describe this function'

let ws: Blockly.Workspace

beforeEach(() => {
  resetBlockRegistry()
  installCorePalette()
  installBlockDefinitions()
  ensureBlocklyLocale()
  // Bubbles ON, as on the real canvas. A plain headless workspace has them off,
  // which is why no other test ever saw this.
  ws = new Blockly.Workspace(new Blockly.Options({ comments: true }))
})

afterEach(() => ws.dispose())

const open = (source: string): string => {
  loadWorkspace(pythonToBlocks(source).workspace, ws)
  return generateProgram(ws).code
}

describe('opening a file whose functions have no description', () => {
  it('does not write one', () => {
    const source = 'def stop():\n    print(1)\n\ndef double(n):\n    return n * 2\n'
    expect(open(source)).toBe(source)
  })

  it('keeps the descriptions that are there, the stock one included', () => {
    const source = `def go():\n    """Drive off."""\n    print(1)\n\ndef stop():\n    """${STOCK}..."""\n    print(2)\n`
    expect(open(source)).toBe(source)
  })

  it('still prompts on a function block dragged from the drawer', () => {
    open('def stop():\n    print(1)\n')
    expect(ws.newBlock('procedures_defnoreturn').getCommentText()).toContain(STOCK)
    expect(ws.newBlock('procedures_defreturn').getCommentText()).toContain(STOCK)
  })

  it('puts the prompt back when a load fails', () => {
    const broken = { blocks: { languageVersion: 0, blocks: [{ type: 'no_such_block' }] } }
    expect(() => loadWorkspace(broken as never, ws)).toThrow()
    expect(ws.newBlock('procedures_defnoreturn').getCommentText()).toContain(STOCK)
  })
})
