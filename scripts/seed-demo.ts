/**
 * Seed the demo space into the configured data directory.
 *   npm run seed:demo
 * Safe to run repeatedly: it returns the existing demo space if one exists.
 */
import { env } from '../server/env.js'
import { createDemoSpace } from '../server/demo.js'

const space = await createDemoSpace()
console.log(`示例场景已就绪：${space.name}`)
console.log(`  id : ${space.id}`)
console.log(`  wiki: ${space.wikis.map((w) => `${w.name}(${w.pageCount} 页)`).join(', ')}`)
console.log(`  data: ${env.dataDir}`)
console.log(`\n启动后访问 http://127.0.0.1:5173/#/space/${space.id}/chat`)
