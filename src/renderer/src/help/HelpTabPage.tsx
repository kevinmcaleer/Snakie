import type { JSX } from 'react'
import { Markdown } from '../components/Markdown'
import { useHelpTab } from './help-tab-store'
import './HelpTabPage.css'

/** The Help tab's page (#1511): one article at a comfortable reading width. */
export default function HelpTabPage(): JSX.Element {
  const tab = useHelpTab()
  return (
    <div className="help-tab" role="tabpanel" aria-label={tab.title}>
      <article className="help-tab__col">
        <p className="help-tab__crumb">Help</p>
        <h1 className="help-tab__title">{tab.title}</h1>
        <Markdown source={tab.body} />
      </article>
    </div>
  )
}
