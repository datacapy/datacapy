import { DataSourceContext } from 'data-source/context'
import { DataSourceInterface } from 'data-source/interface'
// Type only: repo.ts imports this file, so a value import would be a cycle
import type { Repo, TransactionOptions } from './repo'

const DEFAULT_TRANSACTION_ATTEMPTS = 3

// Runs a function in a transaction on a repo's datasource, retrying on lock conflicts. See
// Repo.transaction() for the contract.
export class RepoTransactionRunner {
  constructor(private repo: Repo<any>) {}

  async run<R>(
    context: DataSourceContext,
    fn: (context: DataSourceContext, tx: DataSourceInterface) => Promise<R>,
    options: TransactionOptions = {}
  ): Promise<R> {
    if (!this.repo.config.dataSource) {
      throw new Error(
        `No dataSource configured for repo: ${this.repo.getName()}`
      )
    }
    const maxAttempts = Math.max(
      1,
      options.maxAttempts ?? DEFAULT_TRANSACTION_ATTEMPTS
    )

    for (let attempt = 1; ; attempt++) {
      try {
        return await this.runOnce(context, fn)
      } catch (error) {
        if (attempt >= maxAttempts || !this.isRetryableLockError(error)) {
          throw error
        }
        const delayMs = this.retryDelayMs(attempt, options.backoffMs)
        this.repo.logger.warn(
          `Transaction on ${this.repo.getName()} hit a lock conflict (attempt ${attempt}/${maxAttempts}), retrying in ${delayMs}ms`
        )
        await new Promise((resolve) => setTimeout(resolve, delayMs))
      }
    }
  }

  // Deadlock victim (1213) and lock wait timeout (1205): both are rolled back by the server
  // and designed to be retried by the client.
  private isRetryableLockError(error: unknown): boolean {
    const errno =
      typeof error === 'object' && error !== null
        ? (error as { errno?: unknown }).errno
        : undefined
    return errno === 1213 || errno === 1205
  }

  private retryDelayMs(attempt: number, backoffMs?: number[]): number {
    if (backoffMs) {
      return backoffMs[Math.min(attempt, backoffMs.length) - 1] ?? 0
    }
    return 20 + Math.floor(Math.random() * 80) * attempt
  }

  private async runOnce<R>(
    context: DataSourceContext,
    fn: (context: DataSourceContext, tx: DataSourceInterface) => Promise<R>
  ): Promise<R> {
    const dataSourceName = this.repo.config.dataSource
    const dataSource = await this.repo.getDataSource(context)

    try {
      const lease = await dataSource.transactionStart()
      const txContext = context.withActiveDataSource(dataSourceName, lease)

      try {
        const result = await fn(txContext, lease)
        await lease.transactionCommit()
        return result
      } catch (error) {
        await lease.transactionRollback()
        throw error
      }
    } finally {
      this.repo.releaseDataSource(context)
    }
  }
}
