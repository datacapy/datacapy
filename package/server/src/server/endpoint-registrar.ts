import { Repo, Service } from '@datacapy/om'

import {
  ConfigurationManagerInterface,
  AclRegistryInterface,
  ApiConfigRegistryInterface,
  EndpointRegistrarInterface,
  LoggerInterface,
} from './interfaces'
import { ServerApiConfig } from '../api-config'
import { EndpointPathChecker } from './endpoint-path-check'
import ServerAcl from '../acl'
import { ServerRemoteObject } from '../remote-object'
import {
  ErrorTranslator,
  RequestLogFormatter,
} from '../remote-object/interfaces'
import type { HttpAdaptor } from '../adaptor/types'

/**
 * Converts camelCase to kebab-case
 * Example: 'surveyParticipant' -> 'survey-participant'
 */
function camelToKebab(input: string): string {
  return input ? input.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase() : ''
}

/**
 * Responsible for endpoint registration coordination
 * Follows Single Responsibility Principle
 */
export class EndpointRegistrar implements EndpointRegistrarInterface {
  private configurationManager: ConfigurationManagerInterface
  private adaptor: Pick<HttpAdaptor, 'route' | 'bodyParsers'>
  private aclRegistry: AclRegistryInterface
  private apiConfigRegistry: ApiConfigRegistryInterface
  private logger: LoggerInterface
  private errorTranslator?: ErrorTranslator
  private requestLogFormatter?: RequestLogFormatter
  private pathChecker = new EndpointPathChecker()

  constructor(
    configurationManager: ConfigurationManagerInterface,
    adaptor: Pick<HttpAdaptor, 'route' | 'bodyParsers'>,
    aclRegistry: AclRegistryInterface,
    apiConfigRegistry: ApiConfigRegistryInterface,
    logger: LoggerInterface
  ) {
    this.configurationManager = configurationManager
    this.adaptor = adaptor
    this.aclRegistry = aclRegistry
    this.apiConfigRegistry = apiConfigRegistry
    this.logger = logger
  }

  setRequestLogFormatter(formatter?: RequestLogFormatter): void {
    this.requestLogFormatter = formatter
  }

  registerEndpoints(): void {
    const apiConfigs = this.apiConfigRegistry.getApiConfigs()
    if (apiConfigs) {
      for (const apiConfig of apiConfigs) {
        this.registerEndpointsConfig(apiConfig)
      }
    }
  }

  private registerEndpointsConfig(config: ServerApiConfig): void {
    let remoteObjectName: string | null = null
    let remoteObject: Repo<any> | Service | null = null
    const modelManager = this.configurationManager.getModelManager()

    if (config.object) {
      remoteObject = config.object
    } else if (config.service) {
      remoteObjectName = config.service
      remoteObject = modelManager.services[remoteObjectName]
    } else if (config.repo) {
      remoteObjectName = config.repo
      remoteObject = modelManager.repos[remoteObjectName]
    }

    const path =
      config.path != null ? config.path : '/' + camelToKebab(remoteObjectName)

    const aclConfig = config.acl ? config.acl : {}
    const endpointsDisable = config.disable ? config.disable : {}
    const endpointDisableGroup = config.disableGroup ? config.disableGroup : {}
    const endpoints = config.endpoints ? config.endpoints : {}

    if (config.enable === false) return

    // Remove any endpoints that have been disabled
    for (const endpointName in endpoints) {
      const groups = endpoints[endpointName].groups
      if (Array.isArray(groups)) {
        groups.forEach(function (group) {
          if (endpoints[endpointName] && endpointDisableGroup[group] == true) {
            delete endpoints[endpointName]
          }
        })
      }
      if (endpoints[endpointName] && endpointsDisable[endpointName] == true) {
        delete endpoints[endpointName]
      }
      if (endpoints[endpointName] && endpoints[endpointName].enable === false) {
        delete endpoints[endpointName]
      }
    }

    // This service has no end points - nothing more to do
    if (Object.keys(endpoints).length == 0) return

    for (const problem of this.pathChecker.check({ ...config, endpoints })) {
      this.logger.warn?.(`[${remoteObjectName ?? path}] ${problem}`)
    }

    const acl = new ServerAcl({
      rules: aclConfig.rules,
      endpoints,
    })
    acl.loadDefaultRoleAssessors()
    acl.setRepos(modelManager.repos)
    const aclRoleAssessors = this.aclRegistry.getRoleAssessors()
    for (const role in aclRoleAssessors) {
      acl.addRoleAssessor(aclRoleAssessors[role])
    }

    const serverConfig = this.configurationManager.getConfig()
    const remote = new ServerRemoteObject(
      remoteObject,
      {
        path,
        endpoints,
        server: serverConfig,
        remoteObjectName,
      },
      modelManager
    )
    remote.setLogger(this.logger)
    remote.setErrorTranslator(this.errorTranslator)
    remote.setRequestLogFormatter(this.requestLogFormatter)
    remote.setAcl(acl)
    remote.registerRoutes(this.adaptor)
  }
}
