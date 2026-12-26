import type { ApiDerived } from '../apis/derive';
import type { ClickHouseDerived } from '../clickhouse/derive';
import type { PostgresDerived } from '../postgres/derive';
import type { ClusterDerived } from '../clusters/derive';
import type { EndpointDerived } from '../endpoints/derive';
import type { MachineDerived } from '../machines/derive';
import type { NatsDerived } from '../nats/derive';
import type { RedisDerived } from '../redis/derive';
import type { ProxyDerived } from '../proxies/derive';
import type { StackDerived } from '../stacks/derive';
import type { WebappDerived } from '../webapps/derive';
import type { WorkerDerived } from '../workers/derive';
import type { ZitadelDerived } from '../zitadel/derive';

/** What a collection of any kind of resource derives; `kind` tells them apart. */
export type ResourceDerived = NatsDerived | RedisDerived | ClickHouseDerived | PostgresDerived | WorkerDerived | ApiDerived | WebappDerived | ProxyDerived | ZitadelDerived | EndpointDerived | MachineDerived | ClusterDerived | StackDerived;
