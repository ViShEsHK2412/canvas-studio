import type { ComponentMeta } from '../meta.ts'

export const filePanelMeta = {
  component: 'FilePanel',
  whenNotToUse: [
    {
      when: 'Editing the CSS of one picked element',
      why: 'The files panel is the second tier: whole files, far from the element. The element’s rules belong beside it.',
      instead: '<CssRuleBlock>',
    },
    {
      when: 'Settings or properties of the canvas or an object',
      why: 'Its tabs are files of one object and its body is an editor; it has no sections or fields.',
      instead: '<Section> in a docked panel',
    },
  ],
  limits: { maxLabelChars: 24 },
  aliases: ['code panel', 'files', 'editor panel', 'side panel'],
  example:
    '<FilePanel title={name} width={w} minWidth={320} maxWidth={max} onWidthChange={setW} tabs={tabs} tab={tab} onTabChange={setTab} onClose={close}>{editor}</FilePanel>',
} satisfies ComponentMeta

export const fileBannerMeta = {
  component: 'FileBanner',
  whenNotToUse: [
    {
      when: 'A notice that needs no decision and passes on its own (saved, reloaded)',
      why: 'The banner stays until it is resolved and pushes the editor down.',
      instead: '<Toasts>',
    },
  ],
  limits: { maxLabelChars: 90 },
  example:
    '<FileBanner tone="warning" actions={<Button>Use theirs</Button>}>Claude changed styles.css while you were typing.</FileBanner>',
} satisfies ComponentMeta

export const fileListMeta = {
  component: 'FileList',
  whenNotToUse: [
    {
      when: 'Items a person picks or acts on',
      why: 'It is a plain read-only list of names, with no focus or selection.',
      instead: '<Select> or <MenuButton>',
    },
  ],
  example: '<FileList items={assets} empty="No assets." />',
} satisfies ComponentMeta

export const versionListMeta = {
  component: 'VersionList',
  whenNotToUse: [
    {
      when: 'A list of names nobody picks (assets, files)',
      why: 'Every row is a button that opens a comparison.',
      instead: '<FileList>',
    },
  ],
  limits: { maxLabelChars: 40 },
  aliases: ['history', 'versions', 'timeline', 'revisions'],
  example: '<VersionList rows={rows} selected={n} onSelect={compare} empty="No versions yet." />',
} satisfies ComponentMeta
