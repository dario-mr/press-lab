import { test as base } from '@playwright/test'

/** Browsers launched together can lose macOS's shared shader cache, then freeze for 10 s or more recompiling every shader. */
export const test = base.extend<object, { stagger: void }>({
  stagger: [async ({}, use, { parallelIndex }) => {
    await new Promise(resolve => setTimeout(resolve, parallelIndex * 1000))
    await use()
  }, { scope: 'worker', auto: true }],
})
