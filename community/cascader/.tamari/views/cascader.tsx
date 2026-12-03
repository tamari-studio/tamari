// A ReUI cascader (reui.io/components/cascader) over sample places. The component lives in
// ui/reui/cascader/ (MIT, see ui/reui/LICENSE); swap PLACES in _places.ts for your own tree.
import { useState } from 'react'
import { Cascader, CascaderContent, CascaderEmpty, CascaderList, CascaderPanel, CascaderStatus, CascaderTrigger } from '../ui/reui/cascader/cascader'
import { CascaderItems } from '../ui/reui/cascader/cascader-item'
import { CascaderBreadcrumb, CascaderInput, CascaderNav, CascaderValue } from '../ui/reui/cascader/cascader-nav'
import { Button } from '../ui/button'
import { Page } from '../ui/kit'
import { PLACES } from './_places'

export const config = {
  title: 'Cascader',
  icon: 'world'
} as const

export default function CascaderView() {
  const [value, setValue] = useState('')

  return (
    <Page title="Cascader">
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">Where is it?</span>
        <Cascader items={PLACES} value={value} onValueChange={setValue} searchScope="global">
          <CascaderTrigger aria-label="Place" render={<Button variant="outline" className="w-72 justify-between gap-2 font-normal" />}>
            <CascaderValue placeholder="Pick a region, country or city" maxSegments={3} />
          </CascaderTrigger>
          <CascaderContent className="w-80">
            <CascaderPanel>
              <CascaderNav>
                <CascaderInput />
              </CascaderNav>
              <CascaderBreadcrumb />
              <CascaderEmpty />
              <CascaderList>
                <CascaderItems />
              </CascaderList>
              <CascaderStatus />
            </CascaderPanel>
          </CascaderContent>
        </Cascader>
        <p className="text-sm text-muted-foreground">
          {value ? <>Stored as <code className="font-mono">{value}</code></> : 'Nothing picked yet. Search by name, or open a region.'}
        </p>
      </div>
    </Page>
  )
}
