// Compile-time tests for the `./tags` subpath and the root `tagsSchema` name,
// checked by `tsc -p tsconfig.types.json`.
import type { tagsSchema } from '../index'
import type { Default, Trim } from './public'

const viaSubpath: string & Trim = 'hello'
const count: number & Default<0> = 3
// both routes name the same tag
const viaRoot: string & tagsSchema.Trim = viaSubpath

export { viaSubpath, viaRoot, count }
