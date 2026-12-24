import { JSON_DOCUMENT_COLUMN_NAME } from './mysql-constants'
import { sanitizeJsonPathKey } from './mysql-sql-utils'

/**
 * The SQL for a dotted field path into the JSON document.
 *
 * As in MongoDB, a segment made only of digits is an array index when its parent is an array and
 * an object key otherwise. Only the row knows which, so SQL picks the path. A path with no such
 * segment is a plain literal.
 */
export class MysqlJsonPath {
  // Each choice repeats the path before it, so the SQL doubles with every one
  private static readonly MAX_INDEX_SEGMENTS = 4

  /** The path, as a SQL string literal or an expression that yields one */
  readonly sql: string
  private isLiteral = true
  // One per digit segment: true for the rows where it indexes an array
  private readonly arrayTests: string[] = []
  // Set when the last segment is made of digits
  private lastIndex?: { index: string; parent: string; isArray: string }

  constructor(field: string) {
    const [root, ...rest] = sanitizeJsonPathKey(field).split('.')
    // The document is an object, so the first segment is always a key
    let sql = `'$.${root}'`
    let literal = ''
    const segments = field.split('.').slice(1)

    segments.forEach((segment, position) => {
      if (!/^\d+$/.test(segment)) {
        literal += `.${rest[position]}`
        return
      }
      if (this.arrayTests.length === MysqlJsonPath.MAX_INDEX_SEGMENTS) {
        throw new Error(`Too many array indexes in JSON path key: ${field}`)
      }
      const parent = this.append(sql, literal)
      const isArray = `JSON_TYPE(${this.extractAt(parent)}) <=> 'ARRAY'`
      this.arrayTests.push(isArray)
      sql = `IF(${isArray}, ${this.append(parent, `[${segment}]`)}, ${this.append(parent, `."${segment}"`)})`
      literal = ''
      this.isLiteral = false
      if (position === segments.length - 1) {
        this.lastIndex = { index: segment, parent, isArray }
      }
    })

    this.sql = this.append(sql, literal)
  }

  extract(): string {
    return this.extractAt(this.sql)
  }

  /** The JSON value, using `->` where MySQL allows it: it only takes a literal path */
  json(): string {
    return this.isLiteral
      ? `${JSON_DOCUMENT_COLUMN_NAME}->${this.sql}`
      : this.extract()
  }

  /** The unquoted text, using `->>` where MySQL allows it */
  text(): string {
    return this.isLiteral
      ? `${JSON_DOCUMENT_COLUMN_NAME}->>${this.sql}`
      : `JSON_UNQUOTE(${this.extract()})`
  }

  /** The path of an element of the array at this path */
  element(index: number): string {
    return this.append(this.sql, `[${index}]`)
  }

  lastElement(length: string): string {
    return this.isLiteral
      ? `CONCAT(${this.sql.slice(0, -1)}[', ${length} - 1, ']')`
      : `CONCAT(${this.sql}, '[', ${length} - 1, ']')`
  }

  /** True for the rows where the last segment is an array index, if it can be one */
  isArrayElement(): string | undefined {
    return this.lastIndex?.isArray
  }

  /** True for the rows where any segment is an array index, if one can be */
  traversesArray(): string | undefined {
    return this.arrayTests.length ? this.arrayTests.join(' OR ') : undefined
  }

  /**
   * Leaves the document alone when the path ends past the end of an array, where JSON_SET would
   * append the value
   */
  guardWrite(write: string): string {
    if (!this.lastIndex) return write
    const { index, parent, isArray } = this.lastIndex
    return `IF(NOT (${isArray}) OR JSON_LENGTH(${this.extractAt(parent)}) > ${index}, ${write}, ${JSON_DOCUMENT_COLUMN_NAME})`
  }

  private extractAt(path: string): string {
    return `JSON_EXTRACT(${JSON_DOCUMENT_COLUMN_NAME}, ${path})`
  }

  private append(path: string, suffix: string): string {
    if (!suffix) return path
    return path.startsWith("'")
      ? `${path.slice(0, -1)}${suffix}'`
      : `CONCAT(${path}, '${suffix}')`
  }
}
