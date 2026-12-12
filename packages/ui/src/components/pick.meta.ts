import type { ComponentMeta } from '../meta.ts'

export const pickOutlineMeta = {
  component: 'PickOutline',
  whenNotToUse: [
    {
      when: 'Showing that a canvas object is selected',
      why: 'Objects have their own selection ring and handle (engine.ts); PickOutline marks an element inside an object.',
      instead: 'the object selection ring',
    },
    {
      when: 'Drawing it inside the object page',
      why: 'Inside the object it scales with zoom and is clipped by the object edge.',
      instead: 'draw it in the canvas layer, converted with the camera',
    },
  ],
  aliases: ['hover box', 'element outline', 'inspector box', 'pick tag'],
  example:
    '<PickOutline box={{ x: 40, y: 80, width: 320, height: 48 }} name="h1 &quot;Pro plan&quot;" />',
} satisfies ComponentMeta
