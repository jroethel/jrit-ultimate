import { defineWebExtension } from '@/sdk/solid'
import { POINT, Pointing } from './point.solid.tsx'

export default defineWebExtension({
  slots: { overlay: [Pointing] },
  commands: [
    {
      id: POINT,
      title: 'Point at a part to get its name',
      group: 'Ultimate',
      opens: true,
      run: (context) => context.open(POINT),
    },
  ],
})
