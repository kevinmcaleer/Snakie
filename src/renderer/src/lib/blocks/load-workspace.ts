import * as Blockly from 'blockly/core'
import type { BlocksWorkspace } from '../../../../shared/blocks-doc'

/** The text Blockly puts in the bubble of every `def` block it creates. */
const STOCK_DESCRIPTIONS = ['PROCEDURES_DEFNORETURN_COMMENT', 'PROCEDURES_DEFRETURN_COMMENT'] as const

/**
 * Load a workspace without describing the learner's functions for them.
 *
 * A `def` block starts life with the bubble *Describe this function...*. On one
 * dragged out of the drawer that is a prompt. On one being LOADED it is a line
 * nobody wrote: the bubble is the function's docstring (`docstring.ts`), and a
 * saved block with no description has nothing to replace the stock one with, so
 * opening a file in Blocks added `"""Describe this function..."""` to every
 * function that had no docstring.
 *
 * Blockly skips the bubble when the message is empty, so the two messages are
 * blanked while the load runs. That is safe because loading is synchronous:
 * nothing else can read them in between.
 */
export function loadWorkspace(workspace: BlocksWorkspace, ws: Blockly.Workspace): void {
  const kept = STOCK_DESCRIPTIONS.map((key) => Blockly.Msg[key])
  for (const key of STOCK_DESCRIPTIONS) Blockly.Msg[key] = ''
  try {
    Blockly.serialization.workspaces.load(workspace, ws)
  } finally {
    STOCK_DESCRIPTIONS.forEach((key, i) => {
      Blockly.Msg[key] = kept[i]
    })
  }
}
