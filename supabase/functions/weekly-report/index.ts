import { createWeeklyReport } from './handler.ts'

Deno.serve(createWeeklyReport({ env: (name) => Deno.env.get(name) }))
