---
title: "Wanix Link"
date: "2026-11-30"
status: draft
description: "Architecture and protocol specification for Wanix Link, a self-hostable, identity-addressed service network."
---

*Architecture and protocol specification · Working draft · November 30, 2026*

Link is a self-hostable, identity-addressed service network. It connects applications, machines, browser runtimes and other nodes without requiring a host-level VPN. It combines a registry, an authenticated peer transport, a relay and an optional public HTTP gateway. It is the networking component of Wanix Grid, but is designed to be useful independently.

This document specifies proposed v1 contracts. It consolidates the Grid networking discussion and supersedes the earlier assumption that each Wanix server requires its own custom public reverse tunnel. It does not specify a new NAT traversal or encryption protocol. The initial transport implementation should be evaluated against Tailcat; Iroh is an alternative. Concrete upstream adapter APIs are not frozen by this document.

## 1. Goals and boundaries

- Connect to named services on authorized nodes, regardless of their physical network or public IP.
- Support native programs, embedded applications, H9 services and browser nodes. Both sides can initiate connections.
- Use direct encrypted connections where practical; fall back to a relay. Provide a relay-only privacy mode.
- Provide a small CLI, Go library and embeddable server, without requiring a virtual network interface, privileged routing changes, H9, Wanix Run, dotfs or Hankoid.
- Use Wanix ID (Hankoid) as the default identity and authorization provider for Grid, through replaceable interfaces. Standalone installations can use static key policies.
- Publish selected HTTP services using an ordinary public hostname and existing ingress infrastructure. Public ingress is distinct from private connectivity.
- Keep the initial deployment simple: one coordination server per administrative network, with persistent state and explicitly acknowledged availability limits.

Non-goals for v1: a general IP overlay, subnet routing, exit nodes, arbitrary public TCP/UDP ingress, globally federated discovery, transparent service migration, a scheduler, resource inventory, a new cryptographic protocol, or a mandatory synthetic filesystem for the control plane.

### Component boundaries

| Component | Responsibility |
| --- | --- |
| **Link registry** | Node identity binding, names, endpoints, presence, service records and publication records |
| **Link transport** | Authenticated byte streams, backend selection, direct/relayed path management |
| **Link relay** | Rendezvous and fallback packet/connection forwarding under admission and quota policy |
| **Link gateway** | Public HTTP routing to explicitly published private services |
| **Wanix ID / Hankoid** | Human and machine identities, enrollment, token issuance, approval, grants and revocation |
| **Hyper9** | Namespace composition, local and remote service consumption, isolation |
| **Wanix Run** | Tasks, executors, placement, supervision and resource policy |
| **dotfs** | Persistent files, synchronization, content addressing and distribution |

A grid server may embed all Link subsystems and ID alongside storage. Link does not import any Grid-specific runtime code. In particular, the registry does not contain executor load, task state or filesystem contents. Clients fetch those directly from the appropriate services.

## 2. Architecture and topology

```mermaid
flowchart TD
    Internet[Public HTTP clients] --> Edge[Cloudflare Tunnel / other ingress]
    Edge --> Gateway[Link HTTP gateway]
    ID[Wanix ID or other credential authority] -. issues credentials .-> A
    ID -. issues credentials .-> B
    ID -. issuer metadata and revocation .-> Registry
    subgraph Server[Link server - initial single deployment]
        Registry[Registry + policy + persistent state]
        Relay[Private relay / rendezvous]
        Gateway
    end
    subgraph Peers[Independent nodes]
        A[Laptop / embedded app]
        B[Server / H9 node]
        C[Browser node]
    end
    A -. register / resolve .-> Registry
    B -. register / resolve .-> Registry
    C -. register / resolve .-> Registry
    A <-->|direct encrypted stream| B
    A <-->|encrypted relay traffic| Relay
    B <-->|encrypted relay traffic| Relay
    C <-->|encrypted relay traffic| Relay
    Gateway -->|authorized Link connection| B
    Gateway -. read publications .-> Registry
```

The registry is not on the ordinary private data path. A node resolves a service, obtains connection authority if required, then dials its peer directly or through the relay. A peer can both listen and dial using one logical node identity. Directness is a property of a connection, not of an advertised service.

The server is initially a single coordination point and may also run a node. Established direct connections may survive a server failure until their existing authorization expires; registry operations, fresh authorizations, relay traffic and gateway traffic may not. Section 13 defines this explicitly.

A Link network is an administrative and trust domain, not an execution boundary. A Wanix Grid usually uses one Link network. A standalone Link installation is the same networking system without the other Grid components. A node can join several networks through separately configured identities, keys and sessions; v1 does not merge those networks or federate their registries.

## 3. Addressing and identities

### Names and identities

| Identifier | Meaning | Lifetime |
| --- | --- | --- |
| Network ID | Stable identifier of an administrative Link network, distinct from its base URL | Network lifetime |
| Principal | Issuer-qualified identity `(iss, sub)` of the owner, machine, user or service | Identity-provider lifecycle |
| Node ID | Registry-assigned opaque ID for a Link node | Until removed |
| Node name | Human-friendly alias unique within a network | Renameable |
| Session ID | Random ID for an active registration | Presence session |
| Generation | Increasing fencing number for the node's active session | Re-registration |
| Transport identity | Backend-specific public key or equivalent authenticated identity | Until rotated |
| Service ID | Opaque stable identity of an advertised service | Until removed |
| Service name | Human-friendly name unique within a node | Renameable |
| Publication ID | Identity of a public hostname route | Until removed |

A node is not necessarily a machine: a desktop daemon, application process, container, browser tab or H9 runtime can each register as a node. One principal may own several nodes, subject to policy. An ephemeral node does not need a persistent name or a persistent machine enrollment. It does need an authorized principal and session-bound transport key. Browser nodes may initially use user-delegated, narrowly scoped registration authority rather than a durable machine credential.

Node identity is independent of endpoint and IP changes. Principal identity is independent of human-readable names. A transport key must be bound to the registered node, not merely supplied by a client without proof.

### Dial syntax

```text
build1!9p
build1!ssh
home!web
grid!build1!9p
```

The first three forms are Link-relative addresses using the configured network. The last is a Hyper9 dial-string convention for routing a named service through the Link adapter. Keep this convention compatible with Wanix Run's namespace examples. The Go API uses structured targets rather than parsing concatenated strings throughout the implementation.

Proposed v1 names are lowercase ASCII labels (`[a-z0-9]` with internal hyphens, 1–63 characters). A name may not begin or end in a hyphen. IDs are opaque and should not be parsed by clients. Resolve names within an explicitly selected network; never search unrelated networks silently. For security-sensitive or persistent references, pin node and service IDs rather than depending on names that may be renamed or reassigned.

A resolved target includes the node ID, service ID, generation, service protocol and expected peer key. Backend connection descriptors are returned separately and may contain secrets. The friendly address never embeds a private key or bearer credential.

## 4. Standalone usage and product interface

The standalone CLI can be called `link`; the integrated `wanix link` command exposes the same operations. Earlier `wanix join` and `wanix publish` examples can remain convenience aliases. All syntax below is proposed.

```sh
# Server: registry, relay, and optional gateway in one process.
link serve --config link.toml

# Enroll a persistent node using the configured authority.
link join https://link.example.com --name build1
link up

# Advertise existing local services (no host VPN or new public port).
link expose ssh tcp://127.0.0.1:22
link expose postgres tcp://127.0.0.1:5432
link expose web http://127.0.0.1:3000

# On another enrolled node:
link ls
link inspect build1
link dial build1!ssh
link forward build1!postgres 127.0.0.1:15432
link forward build1!web 127.0.0.1:8080

# Use ordinary tools with the private service network.
ssh -o 'ProxyCommand=link dial build1!ssh' builder@build1
psql -h 127.0.0.1 -p 15432

# Publish only the selected HTTP service.
link publish build1!web --name myapp
link publications
link unpublish myapp

# Disconnect without removing enrollment or the persistent node name.
link down
# Remove node registration and locally held Link credentials.
link leave
```

`join` establishes local membership/configuration and creates or selects a registry node. `up` starts a presence session and service listeners. The desktop app or service manager can keep the daemon running. `expose` adds a forwarding rule to the local daemon; `forward` accepts local connections and dials a named remote service. Both bind local forwarding endpoints to loopback by default; non-loopback listeners require explicit configuration. `dial` provides a raw byte stream through stdin/stdout, diagnostics only on stderr. Half-close is preserved where available.

`leave` removes Link's registration and credentials only after successful deregistration; a distinct local forget operation is needed when offline. Leaving Link must not silently revoke a shared machine identity used by dotfs or other applications. Full machine revocation is an explicit Wanix ID operation.

Applications can embed the networking library instead of running a daemon:

```go
node, err := link.Join(ctx, link.Config{
    Server: "https://link.example.com",
    Name:   "worker1",
    // Credentials, transport adapter, and key store are configured here.
})
if err != nil { return err }
defer node.Close()

ln, err := node.Listen(ctx, "rpc", link.ServiceOptions{Protocol: "tcp"})
if err != nil { return err }
defer ln.Close()
// An ordinary net.Listener; pass it to an RPC or HTTP server.

conn, err := node.Dial(ctx, "build1!rpc")
if err != nil { return err }
defer conn.Close()
```

A service is the unit of connectivity and publication. Link does not automatically expose all host ports or provide access to arbitrary LAN destinations. Local forwarding targets are explicitly configured by an authorized operator. This is what makes Link useful for application RPC, databases, development servers, CI workers, agents and personal infrastructure independently of Wanix Grid.

## 5. Identity, credentials and authorization

Link is identity-aware, not Hankoid-dependent. Its default Grid deployment uses the Hankoid machine identity and enrollment specification. A machine authenticates as itself, not as its owner. In standalone mode a configured key allowlist and locally signed credentials can satisfy the same contracts. The transport adapter must not implement an OAuth login or human approval UI.

### Separate layers of authority

| Layer | Credential / policy | Enforced by |
| --- | --- | --- |
| Identity enrollment | User/device login or machine key with approved enrollment | ID provider |
| Registry access | Audience-scoped access token or static authenticated principal | Registry |
| Transport admission | Authenticated transport key, endpoint-specific connection authority, relay admission | Peer transport and relay |
| Service connection | Permission to open a named service on a specific node | Receiving Link listener |
| Resource use | Application-specific credentials and operations, e.g. 9P attach policy | Service itself |
| Publication | Explicit permission to make a particular service publicly accessible | Registry, gateway and target node |

A credential may serve several of these roles only if the deployment deliberately defines that audience and semantics. In particular, possession of a registry token does not grant service access, and authorization to open `build1!9p` does not grant arbitrary access to the filesystem behind it. Link handles service-level admission; the application handles resource-level authorization.

Machine authentication keys and backend transport keys should be separate by default. The machine key remains in a credential broker, and the transport key in the node's transport implementation. Processes consume restricted interfaces, not raw private keys or broad user refresh tokens. Wanix Run and Hyper9 can receive additional application credentials through the namespace or their configured credential broker.

### Default ID integration

For Hankoid Phase 1, a registered machine has an issuer-qualified subject of the form `machine:<uuid>`. It uses `private_key_jwt` client authentication with the OAuth client credentials grant to request short-lived, resource-specific tokens. Link's registry can validate these tokens as a normal protected resource. It accepts user credentials on explicitly configured administrative or ephemeral-node routes. It should not require a Hankoid library, Hanko user database, or a live ID call for every connection.

Example resource identifiers (deployment-defined exact strings):

```text
https://link.example.com/registry
https://link.example.com/connect
https://link.example.com/gateway
```

A native DERP server may not accept OAuth tokens in its protocol. Relay authorization is an adapter-specific integration described in section 9, not a promise that an arbitrary relay speaks OAuth. Future Wanix ID grants and mobile approvals can enrich policy; they are not required for a basic Link release. Phase 1 alone does not supply per-service, sender-constrained, delegated human grants. Link can implement service admission with its own narrow connection tickets, issued under authenticated registry policy, until generic ID grant support is available.

### Provider-neutral interfaces

```go
type Principal struct {
    Issuer  string
    Subject string
    Kind    string
}

type Credentials interface {
    Token(ctx context.Context, audience string, scopes ...string) (string, error)
}

type Verifier interface {
    Verify(ctx context.Context, token, audience string) (Claims, error)
}

type Authorizer interface {
    Authorize(ctx context.Context, subject Principal, action Action,
        resource Resource) (Decision, error)
}
```

`Claims` must expose verified subject, audience, scopes, expiration and any proof binding needed by policy. `Decision` is allow or deny in v1, with an optional future approval-required result. An implementation may delegate policy to ID, use a local policy store, or combine verified ID claims with Link-specific rules. Denial, absent policy, invalid credentials or unavailable required verification fails closed. The client-facing API should expose a typed approval-required result if a future provider supports it rather than silently widening authority.

## 6. Registry data model

A single transactional store is sufficient initially (SQLite for standalone; other stores can implement the same semantics). Durable node names and ownership are separate from transient presence and connection material. Store normalized records rather than treating one unvalidated client-provided document as authoritative.

| Record | Core fields |
| --- | --- |
| Network | ID, display name, canonical registry URL, trusted issuers, policy version |
| Node | ID, network, name, verified owner/principal, labels, ephemeral flag, created/updated time, revision, disabled state |
| Session | Node ID, session ID, generation, endpoint key bindings, lease deadline, last seen |
| Endpoint | Node/session, backend type, public key, route hints, capabilities, descriptor reference, version |
| Service | ID, node, name, protocol, backend selector, policy reference, publishable flag, active state, revision |
| Publication | ID, hostname, target node/service IDs, owner, policy, lease/state, revision |
| Event | Ordered cursor, object kind/ID, revision, event type, timestamp |
| Policy | Subject/role selectors, action, target selectors, effect, revision |

Example of an authorized registry response (not a database schema):

```json
{
  "id": "node_01",
  "name": "build1",
  "principal": {"iss": "https://id.example.com", "sub": "machine:11111111-1111-4111-8111-111111111111"},
  "labels": {"os": "linux", "arch": "amd64"},
  "ephemeral": false,
  "revision": 12,
  "presence": {
    "state": "online",
    "generation": 7,
    "lease_expires": "2026-12-01T04:00:00Z"
  },
  "endpoints": [
    {"backend": "tailcat", "key_id": "key_1", "public_key": "<public-key>", "relay_region": "home", "modes": ["direct", "relay"]}
  ],
  "services": [
    {"id": "svc_01", "name": "9p", "protocol": "9p", "publishable": false},
    {"id": "svc_02", "name": "web", "protocol": "http", "publishable": true}
  ]
}
```

The public-key fields above contain public material only. A Tailcat address that contains a PSK is **not** public metadata. Store it as restricted connection material, encrypt it at rest where persisted, return it only to authorized clients as part of connection setup, and redact it from logs, events, diagnostics, ordinary list and resolve responses. Prefer per-peer credentials or backend allowlists where supported. See section 8.

The registry does not trust an incoming `owner`, `principal`, `generation`, or lease expiry supplied by a registering client. It derives ownership from verified identity and authorized registration policy, assigns IDs and generations, and calculates expiry from server time. Labels are advisory and not authoritative security attributes. Endpoint registrations must establish proof of possession of the transport identity through a backend-specific verifier, or use a separately bound signing identity and authenticated peer challenge. An arbitrary transport-key string signed by the machine is not by itself proof of possession of that transport key.

## 7. Registry protocol

### HTTP interface

HTTPS JSON under `/v1`; authenticated except where explicitly noted. These paths are illustrative but intended as the first interop contract. Browser clients use explicit origin allowlists for CORS; no cross-origin credential forwarding by default.

| Method and path | Semantics |
| --- | --- |
| `GET /v1/info` | Network ID, supported versions, configured authority metadata and relay capabilities; safe bootstrap metadata |
| `POST /v1/nodes` | Create persistent or ephemeral node registration; derive owner from authenticated principal |
| `GET /v1/nodes` | List authorized nodes; filter, paginate, return collection cursor |
| `GET /v1/nodes/{id}` | Read authorized metadata |
| `PATCH /v1/nodes/{id}` | Update name, labels, policy where permitted; conditional revision |
| `DELETE /v1/nodes/{id}` | Remove registration, close presence, invalidate routes and connection authority |
| `POST /v1/nodes/{id}/sessions` | Create active session with transport-key proof; assign next generation |
| `POST /v1/nodes/{id}/sessions/{sid}/renew` | Renew current lease for matching generation |
| `DELETE /v1/nodes/{id}/sessions/{sid}` | Close active presence session without deleting node |
| `PUT /v1/nodes/{id}/endpoints/{backend}` | Replace current endpoint descriptor and binding for backend |
| `DELETE /v1/nodes/{id}/endpoints/{backend}` | Withdraw endpoint |
| `PUT /v1/nodes/{id}/services/{name}` | Advertise or update named service under current session |
| `DELETE /v1/nodes/{id}/services/{name}` | Withdraw service; invalidate connection admission |
| `GET /v1/resolve/{name}/{service}` | Authorized service lookup; public connection metadata only |
| `POST /v1/connect` | Authorize a connection to resolved target; issue ticket and restricted descriptor |
| `GET /v1/events?after={cursor}` | Authorized change stream with resumption |
| `POST /v1/publications` | Request public route |
| `GET /v1/publications` | List authorized routes |
| `GET /v1/publications/{id}` | Inspect route |
| `DELETE /v1/publications/{id}` | Revoke route |

A separate proof challenge may be needed when registering a transport endpoint. The transport backend determines the challenge format and verifier; it must bind the node ID, session ID, network ID, endpoint key and a fresh expiring nonce. A transport key change requires proof for the new key and invalidates tickets bound to the old key. Never allow a client to claim a peer key already assigned to another active node without an explicit transfer or reuse policy.

For v1, one active session per node is sufficient. Replacing it increments the generation atomically and fences stale renewals, endpoint updates and service advertisements. Concurrent runtimes should register separate nodes. A session ID is not a secret that authenticates an update; require the original principal or explicit administrative authority on every mutation. Allow operators to manage nodes without their transport keys, but require proof to register new endpoints.

### Leases and revisions

Proposed defaults: 60-second presence lease, renew every 20 seconds with jitter. Lease duration and cadence are configurable, with server-enforced limits and longer profiles for browser/background operation if needed. A lease indicates recent registration, not proof that all services are reachable. Service health remains the responsibility of the service.

Persistent nodes remain listed as offline after expiry. Services may retain their declarations but are inactive until readvertised by the new session. Ephemeral nodes can be garbage-collected after a short retention interval. Publication records are persistent or separately leased, not automatically reassigned when a node sleeps.

Mutations use conditional revisions (`ETag` / `If-Match` or an equivalent explicit expected revision) and atomic transactions. Retryable creates accept idempotency keys scoped to the caller and operation; conflicting payloads with the same key fail. Session generation is independent of object revision and guards against old processes continuing to advertise after reconnecting.

### Watch and errors

Use SSE or a fetch-streamed SSE-compatible response initially. Each event carries an opaque monotonic cursor; snapshot listing returns a cursor from the same consistent view. Resume strictly after that cursor, or resnapshot if retention has expired (HTTP 410). Emit an invalidation/tombstone if authorization changes make a previously visible record inaccessible. If this cannot be safely filtered, terminate that watch with a resnapshot-required error. Do not include connection secrets in watch records or list responses.

Use stable error codes such as `unauthenticated`, `forbidden`, `not_found`, `name_conflict`, `stale_generation`, `revision_conflict`, `offline`, `no_compatible_transport`, `approval_required`, `quota_exceeded`, `cursor_expired`. HTTP status and a JSON error envelope carry these codes. Unauthorized discovery should not expose object existence when policy requires hiding it. Bound record size, labels, list pages, watches and event retention.

### Optional 9P projection

The core registry is an HTTP service and Go interface. For H9 integration, a read-only synthetic view may be useful without making every registry operation a control file:

```text
/grid/
    nodes/
        build1/
            id
            info
            status
            endpoints/       # public metadata only
            services/
                9p
                web
    publications/
    events
```

Authorization applies to every projection, including walks and previously opened fids after revocation. The view is not the mounted node. `mount grid!build1!9p /n/build1` connects to the real service. Administrative HTTP/Go APIs are sufficient for v1; a mutable 9P registry is not required. This is consistent with keeping filesystem interfaces where they provide useful namespace composition rather than exposing everything as synthetic files.

## 8. Transport and connection protocol

### Backend model

Link transport establishes an authenticated, encrypted stream to another node and selects the named service. Its public API must not depend on any backend's address format, peer key type, internal ports, DERP region numbers or ALPN conventions. An endpoint may advertise several backends; select an intersection using local policy and server configuration. No silent downgrade to plaintext or to a weaker authentication scheme.

| Backend | Proposed role |
| --- | --- |
| Tailcat | First native Go prototype; uses userspace WireGuard/TCP, Tailscale's path machinery and DERP |
| Iroh | Alternative peer transport, using public-key endpoints and QUIC streams with relay fallback |
| Local/direct TLS | Reference/test adapter for loopback and controlled direct networks; no NAT traversal |

Tailcat is attractive because Go embedding fits the rest of the system and normal forwarding needs no OS routing changes. Its upstream API and wire format are explicitly unstable. Its browser build is experimental and relay-only according to the current README. Iroh should remain a candidate, including browser support evaluation, but do not assume interoperation with Tailcat or that every Iroh build has the same capabilities. Different backends can coexist in the directory without interoperating on the wire; both peers need a common backend or an explicitly trusted gateway.

**Tailcat security constraint:** default connection addresses contain a shared secret. They cannot be published in a general service registry. Even a securely delivered node-wide address may admit more clients than a given service permits. Prefer configured client key restrictions, protected descriptor distribution and an authenticated Link service handshake. Test whether the adapter can bind the actual incoming stream to the authenticated peer key. If it cannot, use an authenticated inner channel (e.g. TLS 1.3 with a registry-pinned Link connection key) and bind tickets to that key. Do not infer caller identity from the address supplied by the caller. Do not rely on a public key alone to protect against a relay operator in configurations where Tailcat requires a PSK to exclude it.

### Connection sequence

```mermaid
sequenceDiagram
    participant A as Caller node
    participant R as Link registry
    participant B as Target listener
    A->>R: Resolve build1!9p
    R-->>A: Node/service IDs, generation, public endpoint binding
    A->>R: POST connect (target IDs, backend, caller key)
    R-->>A: Scoped ticket + protected dial descriptor
    A->>B: Authenticated encrypted transport (direct or relayed)
    A->>B: Link hello (service ID, ticket)
    B->>B: Verify peer binding, audience, scope, expiry, admission
    B-->>A: Accepted
    A->>B: Raw service bytes (bidirectional) (9P, SSH, HTTP, RPC)
```

An enrolled caller may also dial a cached endpoint using still-valid authority without a new registry call, if policy and backend support this. A registry resolution is advisory: the target's listener is authoritative for current service availability and admission. Resolve does not reserve capacity or grant access.

### Connection ticket

A proposed v1 connection ticket is a short-lived signed grant issued by Link's registry/authorization service, distinct from the ID token used to request it. Deployments can later substitute a Wanix ID grant with equivalent semantics. The issuer publishes signing verification keys through authenticated metadata. The target validates the signature and all claims locally using cached keys, with bounded freshness and revocation rules.

Example claims (illustrative JWT payload, not a token):

```json
{
  "iss": "https://link.example.com",
  "aud": "urn:wanix:link:network_01:node_01",
  "sub": "node_02",
  "network": "network_01",
  "principal": {"iss": "https://id.example.com", "sub": "machine:22222222-2222-4222-8222-222222222222"},
  "service": "svc_01",
  "target_generation": 7,
  "caller_generation": 3,
  "scope": "connect",
  "cnf": {"jkt": "<caller-connection-key-thumbprint>"},
  "target_key": "<target-connection-key-thumbprint>",
  "iat": 1796097600,
  "exp": 1796097660,
  "session_exp": 1796097900,
  "jti": "ticket_123"
}
```

Require network, source/target identities, service ID, session generations, proof-of-possession key bindings, and time bounds. A ticket is not a user ID token or an application credential. Sign using an explicitly configured algorithm and reject wrong token type, key, audience or issuer; enforce a bounded clock skew. `exp` limits when a stream can be opened; `session_exp` sets its maximum authorized lifetime. A basic v1 profile may use 60-second admission tickets and 5-minute connection grants, with a longer configured session profile or periodic authenticated renewal for durable services. Temporary grants always enforce the authorized maximum lifetime, even on existing streams.

The simplest v1 semantics are a ticket reusable only by the bound authenticated caller until `exp`, to the single named service, for distinct new streams; never reuse it to widen scope or extend session lifetime. Apply replay/connection-rate limits and quotas. Single-use tickets can be added for sensitive services and must then use atomic consumption. Proof is the transport's actual authenticated identity or an explicitly authenticated inner channel, not an unverified header. `jkt` means the RFC 7638 thumbprint of the public JWK for that inner or directly usable key; adapter-specific bindings need a separately versioned claim format.

### Named service dispatch

Use a single authenticated listener per transport where practical; select the service using a small common Link handshake before the application bytes. This avoids forcing the registry to allocate IP-level ports for every service. Backend-specific ports or protocol selectors are internal. Initial transport adapters may use a dedicated listener per service, provided the same logical authorization contract is enforced.

Proposed stream preface for interoperability:

```text
client -> server:  WLINK/1\n
client -> server:  uint32 BE length + UTF-8 JSON hello
server -> client:  uint32 BE length + UTF-8 JSON result
both directions:   raw application byte stream after success
```

```json
{"service":"svc_01","ticket":"<signed-connection-ticket>"}
```

```json
{"ok":true}
```

Rejection is `{"ok":false,"code":"forbidden"}` followed by close; no application bytes are accepted before success. Frame size limited to 64 KiB, handshake deadline 10 seconds by default, strict version matching, reject malformed or duplicate JSON fields, and no plaintext fallback. Peer identity must already be authenticated at this point. The transport channel itself protects the handshake and subsequent bytes. Service dispatch can be standardized without inventing packet-level encryption, stream multiplexing or NAT traversal.

A `net.Conn` should support ordinary read/write, deadlines, close, and cancellation during dialing. Half-close should be exposed where possible and advertised where unavailable. Link must not automatically replay application bytes on reconnect. A dead connection is reported to the caller. New streams may use a new path without changing service identity; migration of an existing stream depends on the transport backend.

### Go boundary

```go
type Target struct {
    NetworkID, NodeID, ServiceID string
    Generation uint64
}

type Peer struct {
    NodeID string
    KeyID  string
}

type Conn interface {
    net.Conn
    Peer() Peer // authenticated, not supplied by remote app headers
}

type Network interface {
    Dial(ctx context.Context, target string) (net.Conn, error)
    Listen(ctx context.Context, service string, opts ServiceOptions) (net.Listener, error)
    Close() error
}

type Transport interface {
    Name() string
    Dial(ctx context.Context, endpoint DialDescriptor) (Conn, error)
    Listen(ctx context.Context, cfg ListenerConfig) (TransportListener, error)
    Close() error
}
```

`TransportListener.Accept` returns an authenticated `Conn`; the Link layer handles the preface and dispatch to logical listeners. Backends unable to supply the required peer authentication must be wrapped in the inner authentication layer or rejected for this profile. `DialDescriptor` is an opaque, potentially secret adapter-specific value. `ListenerConfig` holds backend keys, relay configuration and admission policy. The backend must expose enough diagnostics to distinguish direct and relay paths without requiring the application to know how those paths work. The exact interfaces are sketches; the wire semantics and conformance suite are the compatibility target.

## 9. Relay subsystem

A relay allows two nodes to reach one another when incoming connections are impossible. Link should reuse the relay implementation associated with the chosen transport (DERP for Tailcat, an Iroh relay for Iroh), rather than creating a universal packet relay protocol. Relays provide rendezvous and fallback forwarding; public HTTP ingress is a different subsystem.

The standalone server can embed a supported relay or run a companion process. The hosted service should operate its own relays, rather than depending on Tailcat's best-effort public relay infrastructure. A private deployment may use a compatible relay already available to the operator. Relay URLs/regions are configuration and endpoint hints; they do not define node IDs.

Relay access is not identical to service access. A relay should admit only authorized transport peers for the network, enforce connection/byte limits and avoid open relay abuse. For DERP, evaluate the upstream client-verification and admission hooks and map authenticated transport keys to active node registrations; do not assume DERP supports JWTs or Link service tickets directly. If the upstream hooks are insufficient, use a compatible relay front end or a separately gated listener; prove the resulting security and interoperability before enabling a shared hosted relay. The v1 relay admission contract is a required behavior, not a commitment to a particular upstream flag.

### Privacy and path selection

Modes: `auto` (direct preferred, relay fallback), `relay-only` (no direct-path probing or address exchange), and optional `direct-only` for controlled environments. The adapter must enforce the requested mode or reject it. Merely routing data via a relay while still exposing direct endpoint candidates does not satisfy `relay-only`. The registry should not disclose direct addresses in relay-only mode. Peers can learn IPs in direct mode; relay operators still see connection timing, traffic volume and network addresses, but must not be able to read private service payloads under the configured encryption/authentication profile.

Collect relay bandwidth, connections, admission failures and path-upgrade metrics; never log private connection descriptors or service contents. Support multiple relay regions later without changing the registry or service naming model. Initial single-relay availability is a deliberate tradeoff.

## 10. Public gateway and ingress

The gateway publishes explicitly selected HTTP services. It is an ordinary HTTP reverse proxy whose upstream dialer uses Link. It need not know how the target application runs, and it never grants access to other services on the same node. Public ingress is an optional deployment adapter, not the mechanism for private node-to-node traffic.

### Hosted Wanix

```mermaid
flowchart LR
    U[Public browser] -->|HTTPS myapp.wanix.link| CF[Cloudflare edge]
    CF -->|existing Cloudflare Tunnel| G[Link HTTP gateway]
    G -->|resolve publication| R[(Link registry)]
    G -->|authenticated Link dial| N[Node: web service]
```

A hosted Grid at `wanix.io` can operate a shared gateway for `*.wanix.link`. Cloudflare provides public DNS/TLS and an outbound tunnel to the gateway. The gateway resolves the incoming hostname against its publication records and dials the exact target service over Link. No per-node Cloudflare Tunnel or public inbound port is necessary. A wildcard ingress rule is supported by Cloudflare's documented tunnel configuration; DNS and certificates for the chosen hostname pattern must also be configured explicitly.

Illustrative `cloudflared` configuration (external to Link):

```yaml
# Configure wildcard DNS and edge TLS separately.
tunnel: <tunnel-uuid>
credentials-file: /secure/cloudflared/<tunnel-uuid>.json
ingress:
  - hostname: "*.wanix.link"
    service: http://127.0.0.1:8080
  - service: http_status:404
```

This is an infrastructure example, not an instruction to expose the registry or relay through the public wildcard. The gateway listener is a distinct service with no administrative routes. Link need not have Cloudflare API credentials unless the operator opts into automated DNS/tunnel provisioning later.

### Self-hosted alternatives

| Front end | Model |
| --- | --- |
| Cloudflare Tunnel | Operator-owned hostname or wildcard routed to Link's gateway |
| Tailscale Funnel | Public HTTPS endpoint under the tailnet's supported DNS name and port constraints, forwarded to the gateway or a single exposed service |
| Ordinary reverse proxy | Caddy, nginx or equivalent with public IP and DNS |
| Direct per-node ingress | Operator connects a Cloudflare Tunnel or Funnel directly to an application; bypasses the shared Link gateway |

Direct per-node ingress is intentionally outside Link's control unless explicitly registered and managed by a future ingress adapter. Revoking a Link publication cannot revoke an independently created external tunnel. Tailscale Serve is useful for private tailnet access, not public publishing. Funnel is not an interchangeable custom wildcard-domain provider; respect its current hostname, TLS and port restrictions.

### Publication contract

```json
{
  "id": "pub_01",
  "hostname": "myapp.wanix.link",
  "target": {"node_id":"node_01","service_id":"svc_02"},
  "mode": "http",
  "access": "public",
  "state": "active",
  "revision": 4
}
```

The publication target is pinned to stable node/service IDs, not mutable names. A route may follow a new active session of the same node/service after reauthorization and registration, but must not follow a reused name to another node. The node explicitly marks the service publishable and authorizes this gateway principal to reach it for publication. The registry additionally checks the requesting principal's publication permission and hostname ownership/allocation policy. For v1, publication is limited to HTTP services, including streaming and WebSocket upgrades. Public arbitrary 9P, SSH, databases and raw TCP ports are out of scope. An access-controlled HTTP application can enforce its own user authentication; public mode itself grants anonymous HTTP access.

Names under a managed wildcard are leased to publications, with persistent ownership, reserved names and quota policy. Suggested name reuse quarantine: 30 days, configurable; a high-risk hosted namespace may prefer not to reuse names at all. Deletion, administrative suspension or loss of publication authority disables the route and closes affected gateway streams. Node offline status does not release the name. Keep gateway configuration and publication state separate from DNS provisioning; DNS may still resolve after unpublish, but the gateway must reject requests.

`link publish build1!web --name myapp` resolves IDs, requests a publication, obtains any necessary authorization and returns the allocated HTTPS URL. `--domain app.example.com` is a proposed self-hosted option that requires operator-verified domain configuration; it is not promised for hosted v1. `link unpublish myapp` removes the route, not the underlying private service.

### Gateway enforcement

- Normalize and validate HTTP authority/Host; exact lookup in the configured managed domains. Reject unrecognized hostnames, ambiguous authority, and invalid or duplicate routing headers. No default forwarding to arbitrary targets.
- Verify current publication state before establishing an upstream stream. The gateway is a normal Link client with narrowly scoped service tickets, never a universal administrator. A target may decline a gateway connection even if a route exists.
- Proxy only the configured HTTP service. No arbitrary URL, path-based destination selection, CONNECT tunneling or client-supplied upstream address. Stream request and response bodies with bounded memory; preserve legitimate WebSocket upgrades and long-lived streaming responses.
- Remove untrusted forwarding headers and reconstruct them from a trusted ingress chain. Preserve the canonical public host and scheme where appropriate. Never trust `CF-*` headers from arbitrary direct clients. Bind the tunnel-to-gateway listener locally or authenticate the upstream proxy.
- Do not forward Link, ID or Cloudflare management credentials to applications or public clients. The gateway's service ticket authenticates the gateway to Link, not an anonymous end user to the application.
- Enforce configured request, concurrency, body, header and bandwidth limits. Separate public ingress rate limits from private relay quotas. Return a clear unavailable response for offline targets and a not-found response for unpublished routes.
- Terminate existing gateway connections and pooled upstreams on unpublish, target removal, or grant expiry. Use bounded route-cache lifetimes and fail closed for stale publication policy. Avoid replaying non-idempotent HTTP requests following an ambiguous upstream failure.

Public TLS terminates at the ingress edge or configured reverse proxy. That infrastructure and the Link HTTP gateway can inspect public HTTP traffic. The private Link hop is separately encrypted and authenticated; this is not browser-to-node end-to-end TLS. TLS passthrough is a separate future design. User-hosted applications should live on a domain separate from the ID/control origin (`wanix.link` rather than `wanix.io`). For shared untrusted subdomains, evaluate Public Suffix List registration, cookie isolation, and hostname-reuse risks; do not assume a wildcard certificate supplies application isolation. Hosted public ingress needs abuse reporting, suspension, quotas and an operator response process before general availability.

## 11. Configuration, processes and local management

Link supports an embeddable library and an optional standalone daemon. In the integrated Grid installation, portable services can run inside H9, while the desktop wrapper provisions keys, runtime lifecycle and platform networking. No Link component requires the host to grant broad network or filesystem access to an untrusted task.

Example server configuration (proposed TOML):

```toml
[server]
listen = "127.0.0.1:7443"
public_url = "https://link.example.com"
network = "personal"

[store]
path = "./state/link.db"

[identity]
type = "oidc"
issuer = "https://id.example.com"
registry_audience = "https://link.example.com/registry"
connect_audience = "https://link.example.com/connect"

[transport]
preferred = ["tailcat"]
mode = "auto"

[relay]
type = "derp"
region = "home"
url = "https://relay.example.com"
# Credentials and admission adapter supplied separately.

[gateway]
enabled = true
listen = "127.0.0.1:8080"
domains = ["*.apps.example.com"]
```

In this example an external TLS front end supplies HTTPS for the registry, and the relay has its own reachable HTTPS endpoint. A public gateway is not required to expose the private relay. The concrete relay listener and transport adapter config will be defined after the transport feasibility tests. A fully local reference deployment may instead listen on loopback and use a test CA and direct authenticated transport.

Example node configuration:

```toml
[node]
server = "https://link.example.com"
name = "build1"
identity = "build1-machine"
key_store = "os-keychain"
transport = "tailcat"
mode = "auto"

[services.ssh]
protocol = "tcp"
target = "tcp://127.0.0.1:22"

[services.web]
protocol = "http"
target = "http://127.0.0.1:3000"
publishable = true
```

Config stores credential references rather than private key bytes or reusable bearer tokens. Persistent nodes generate/load keys before registering. Browser nodes should use a narrowly scoped identity, browser-held keys as supported and an in-memory presence session by default. They need not store a machine private key in localStorage. Platform key management and persistence are separate adapter responsibilities.

The daemon provides a local authenticated management socket for CLI and desktop operations: inspect status and path mode, add/remove service forwarding, join/leave, connect/disconnect, publish/unpublish, list nodes, and subscribe to changes. An OS user-only socket or equivalent authenticated IPC is preferred. Management operations are authorized locally and remotely; the daemon is not a credential oracle for arbitrary local users. Exposing the local daemon's dial API inside a task namespace must enforce that task's service grants rather than inheriting the daemon's full node authority.

## 12. Hyper9, Run and Grid integration

Hyper9 does not need to know about OIDC, DERP or public DNS. Provide an adapter that translates its `grid!node!service` dial convention into Link's logical dial API. A caller needs a reachable, authorized Link context. Expose only restricted dialing/listening operations to tasks that have the corresponding authority.

```text
/n/build1          mounted 9P node service
/n/build1/exec     remote Wanix Run executors
/n/build1/ns       Hyper9 namespace provider
/n/build1/srv      posted services
/grid/nodes        optional read-only registry view
```

```sh
# From a Hyper9 / Wanix environment (illustrative syntax):
mount grid!build1!9p /n/build1
ls /n/build1/exec

# Submit a task to an executor reachable through the namespace.
wanix run -x /n/build1/exec/h9 make all
```

The `/n` mount is not a trusted copy of the registry; it is the actual authorized 9P service. Run's executor protocol stays unchanged, and the target Hyper9 namespace can refer to services in either direction:

```text
ns grid!laptop!ns 8f92a7c1
```

When a server executor needs the laptop's namespace, it can dial that service through the same network while the laptop separately connects to the executor. Neither side needs an inbound public HTTP URL. A namespace export ID is not a bearer capability. Hyper9 enforces attachment policy in addition to Link service admission. dotfs similarly uses Link's stream or another authorized transport and retains its own read/write grants and content semantics.

The Grid server can combine Link, ID and dotfs, but these services retain distinct audiences and authority. The mobile administration app consumes Link's node and publication APIs and ID's approval APIs. It may administer nodes without becoming a node or possessing their transport private keys. When future ID approval grants are supported, a publish/connect action can return `approval_required` with a reference to the corresponding authorization request; retry only with a valid grant and still-current target. Link does not implement mobile push approval itself.

### Integration example: browser plus remote compute

```mermaid
sequenceDiagram
    participant P as Browser node
    participant L as Link
    participant R as Run executor on server
    participant N as Browser namespace provider
    P->>L: Resolve and authorize server executor service
    P->>R: 9P task/executor start (namespace reference)
    R->>L: Resolve and authorize browser ns service
    R->>N: Authenticated 9P attach to export
    R->>N: Read files / stdio / resources
    R-->>P: Process status and wait record
```

In practice Run and Hyper9 decide task ownership, namespace realization, dotfs prefetching and restart. Link only supplies authenticated connectivity. Losing the browser or its export is handled by those protocols, not by a transparent network replay mechanism.

## 13. Reliability, revocation and operational security

### Revocation and failure semantics

| Event | Required behavior |
| --- | --- |
| Node sleep or lease expiry | Mark offline; no fresh resolves/admission against stale session; preserve persistent ID/name |
| Node reconnect / generation change | Publish new endpoint bindings; reject old generation's mutations and tickets; do not transfer old connections blindly |
| Service withdrawal | Reject new connections and close affected active streams; unrelated services unaffected |
| Node removed or machine revoked | Invalidate registrations, endpoint authorization, relay admission and publications as applicable; close affected streams on observing event |
| Authorization expiry | Reject new connections; terminate affected active sessions at maximum authorized expiry |
| Direct path lost | Backend may recover via relay if supported; otherwise report connection failure; no automatic application replay |
| Relay unavailable | Existing direct connections can continue under current authority; relay-dependent connections may fail |
| Registry unavailable | No fresh authoritative registration, tickets or publication changes; cached valid authority may permit bounded use |
| ID unavailable | Local verification can continue with valid cached keys/claims and configured freshness; no new ID-issued authority |
| Gateway/front end unavailable | Public HTTP ingress unavailable; private Link may remain usable |

Presence and authorization are deliberately distinct. Losing a registration renewal is evidence of uncertain reachability, not proof a remote process stopped. For private direct sessions already established, the receiving service can honor the previously authorized session until its bounded deadline unless it learns of withdrawal or revocation. New sessions based on cached metadata require a valid ticket, a matching target generation, and the locally configured policy freshness budget. The target may require live presence for sensitive services. Hosted public routes should fail closed if their route-policy freshness bound is exceeded.

The initial implementation should combine local signature verification with a registry event stream and, when configured, the ID provider's machine revocation feed. A feed subscriber tracks its cursor, reconnects and resnapshots on a gap. Relevant revocations advance policy state, invalidate pending/cached tickets, and close matching active sessions. If the feed is stale beyond a configured limit, stop admitting sensitive new sessions and expire existing ones at the policy deadline. Do not advertise instantaneous offline revocation: a disconnected node cannot know a new decision. Use short-lived authority or require online validation when a stronger guarantee is necessary. Ticket verification keys have their own rotation and retirement schedule.

Private streams are encrypted and authenticated; registry and relay operators can still see metadata (which peers communicate, timing, volume and their network addresses). The registry is a trust root for identity-to-key mapping and connection ticket issuance. A compromise of that authority can misdirect new connections or authorize unauthorized parties; pinned peer identities, strict role separation and protected signing keys limit the consequences. A malicious node with access to a service can misuse any authority that service grants; transport encryption is not application sandboxing.

### Operational defaults

- Default deny for unregistered peers, service admission and publication. Permit an explicit same-owner policy or named allowlist for simple standalone networks; membership alone is not a blanket grant.
- Verify issuer and audience on OAuth tokens; separate ID machine authentication keys, transport keys and registry ticket-signing keys. Store secrets in OS credential stores or restricted files; protect backups and rotation.
- Enforce transport admission before accepting expensive work, limit handshake sizes, connection counts and relay throughput, and reject unbounded forwarding loops. Limit service forwarding to operator-configured destinations; no arbitrary dial-proxy/SSRF primitive.
- Log security-relevant metadata (registration, key updates, connection decision, publication, revocation, quota failure) with actor, target, outcome and request ID. Never log tokens, PSKs, raw connection descriptors or private traffic. Restrict logs and retention as they reveal sensitive topology.
- Monitor leases, direct/relay ratio, dial latency, failures, relay bandwidth and gateway request health. These are network diagnostics, not Run's node resource utilization or scheduling information.

Back up the registry database, policy, signing keys and configuration. Restoring a snapshot must invalidate stale sessions and avoid resurrecting removed grants unnoticed (rotate session epochs/keys and revalidate against the identity authority). v1 makes no HA guarantee. Multiple relays and gateways can later share the registry and route state; replicating the registry and its signing/lease authority is a separate problem requiring consistent generation and revocation semantics. Established direct paths should not be routed through a leader merely to achieve HA.

## 14. Go registry and gateway interfaces

The HTTP wire protocol is the remote management contract; Go interfaces are convenient for embedding and tests. Keep registry, transport and gateway packages independently testable.

```go
type Directory interface {
    Resolve(ctx context.Context, name, service string) (ResolvedService, error)
    List(ctx context.Context, filter Filter) (Snapshot, error)
    Watch(ctx context.Context, cursor string) (EventStream, error)
}

type Registration interface {
    Register(ctx context.Context, spec NodeSpec) (Node, error)
    OpenSession(ctx context.Context, nodeID string, spec SessionSpec) (Session, error)
    Renew(ctx context.Context, session SessionRef) (Lease, error)
    Advertise(ctx context.Context, session SessionRef, svc ServiceSpec) (Service, error)
    Withdraw(ctx context.Context, session SessionRef, name string) error
    CloseSession(ctx context.Context, session SessionRef) error
}

type Connector interface {
    AuthorizeConnect(ctx context.Context, req ConnectRequest) (ConnectGrant, error)
}

type Publications interface {
    Publish(ctx context.Context, req PublishRequest) (Publication, error)
    ResolveHost(ctx context.Context, hostname string) (Publication, error)
    Unpublish(ctx context.Context, id string) error
}
```

These client-facing interfaces carry authentication in the configured client's context/credentials. Server-side implementations receive a verified principal from middleware, not an arbitrary subject string. `ConnectRequest` uses stable target IDs, expected generation, backend and an authenticated caller session. `ConnectGrant` includes the signed ticket, protected descriptor, and target key binding. Do not return secrets from the generic `Directory`. `EventStream` must support explicit close and report invalid cursor/policy transitions.

For an HTTP gateway, the upstream dialer is simply a Link network client. In a Go implementation, a per-publication reverse-proxy transport can use a custom `DialContext` that dials the pinned node/service ID. Pooling keys must include the publication and authorization identity; never reuse a connection for a different target or across revoked grants. Invalidate upstream pools and active streams on publication events. The proxy and the route store can be tested with an in-memory network before a real NAT-traversal adapter exists.

## 15. Implementation tracks and dependencies

```mermaid
flowchart TD
    S[Core types + contracts + conformance] --> R[Registry + memory/SQLite stores]
    S --> T[Transport reference adapter]
    S --> A[Identity / admission / tickets]
    S --> C[CLI + embedded client]
    T --> TC[Tailcat + relay integration]
    A --> TC
    R --> N[Integrated node client]
    T --> N
    A --> N
    R --> G[Publications + HTTP gateway]
    T --> G
    A --> G
    N --> H[Hyper9 / Wanix Run integration]
    TC --> H
    G --> E[Cloudflare / hosted ingress]
    N --> W[Browser node adapter]
```

| Workstream | Buildable deliverable | Test dependencies |
| --- | --- | --- |
| `link/spec` | Versioned records, naming, lifecycle, API and wire tests | Fixtures only |
| `link/registry` | HTTP API, transactional memory/SQLite stores, leases, events, publication storage | Fake verifier, clock and transport proof checker |
| `link/auth` | Provider-neutral verification, policy, key binding and scoped tickets | Fake registry, static keys; optional Hankoid integration |
| `link/transport` | Authenticated stream abstractions, common preface, service dispatcher | Direct/loopback TLS adapter and conformance harness |
| `link/transport/tailcat` | Persistent peer keys, safe descriptor exchange, client identity, direct/relay paths | Pinned upstream, self-hosted relay, fake directory |
| `link/relay` | Deployment and admission hooks, rate limits, privacy mode | Test peers and registry membership fixtures |
| `link/gateway` | Publication manager and HTTP proxy | Fake Link dialer and route store; Cloudflare optional |
| `link/client` + CLI | Join/up/down, expose/list/dial/forward/publish | Mock registry and transport, then integrated server |
| `link/h9` | `grid!` dialing and optional read-only 9P projection | Reference Link network; no real ID required |
| `link/web` | Browser identity/session and transport adapter | Same conformance tests where supported |

Identity work need not block transport or registry work: use static keys, a fake issuer and signed test tickets. Gateway work can start on ordinary `net.Conn` streams with a fake directory. The shared interfaces and negative tests, not a large common framework, enable parallel development.

### Milestones

1. **Contract and local demo:** freeze names, record shapes, peer binding, preface and error semantics enough for independent work. Run registry plus direct authenticated transport, static credentials, and two local nodes exchanging a service stream. No H9 or ID dependency.
2. **Private network:** prove Tailcat adapter with persistent multi-peer identity, self-hosted relay, protected PSK distribution, service authorization and revocation. Test two NATed hosts and blocked UDP. Integrate Hankoid Phase 1 via OAuth, without changing transport API.
3. **Standalone product:** daemon and CLI, TCP forwarding, service discovery/watch, lifecycle and operations. Package one binary where upstream relay integration permits; companion relay acceptable initially.
4. **Publication:** shared HTTP gateway with explicit route permissions; front it with Cloudflare Tunnel or a local reverse proxy. Exercise WebSockets, stream expiry, hostile hosts and route removal.
5. **Grid integration:** H9 dialing, namespace export attachments in both directions, Run remote executors, desktop/mobile management; browser relay-only profile after validation.

The milestones are integration checkpoints rather than strictly sequential phases. The Tailcat feasibility spike is an early critical-path experiment. If it cannot meet multi-peer, privacy or authentication requirements without substantial upstream work, evaluate Iroh or another suitable authenticated transport rather than freezing a flawed adapter into the public contract.

## 16. Conformance and acceptance tests

Create backend-independent tests for the canonical service connection and registry contracts; run backend-specific NAT, key handling and platform tests in addition. A fake clock and local transport keep most tests deterministic.

| Area | Minimum acceptance cases |
| --- | --- |
| Enrollment and registry | Correct verified owner; unauthorized registration rejected; stable IDs after reconnect; aliases unique; collisions and reuse safe |
| Key binding | Substituted keys, replayed registration proofs, unknown issuer, wrong audience and unverified peer identity rejected |
| Presence | Lease expiration marks offline; persistent names survive; ephemeral GC; old generation cannot renew or advertise |
| Discovery | Policy-filtered list/resolve/watch; pagination + cursor consistency; stale cursor resnapshot; no PSKs/tickets in generic metadata |
| Connection authorization | Valid ticket reaches exact service; wrong service, peer, network, target key, generation, signature or time rejected before app data |
| Transport | Bidirectional streams, deadlines, cancellation, half-close where advertised; multiple peers and concurrent listeners; no host routing modifications |
| NAT and relay | Direct path on supported network; fallback with UDP blocked; unauthorized relay client rejected; relay quota; actual relay-only mode without direct candidate disclosure |
| Revocation | Removed node or service loses admission; active affected streams close on policy observation; expiry enforced; unrelated streams remain |
| Public ingress | Authorized wildcard route, path/query/header handling, streaming and WebSocket upgrade; unknown/malformed host rejected; no arbitrary upstream routing |
| Publication lifecycle | Unpublish closes streams; offline node does not release name; reused alias never hijacks old route; revoked gateway permission enforced |
| Outage | No new authority while registry/ID unavailable beyond configured freshness; existing valid direct sessions obey deadline; no duplicate replay on reconnection |
| Standalone | No ID, H9, Run or dotfs needed for static-identity service network; embedded SDK and CLI interoperate |
| Grid | Remote 9P mount and reciprocal namespace attach; service reachability does not imply filesystem/executor authority |

An initial release should include an integration demo of two NAT-separated machines: one exposes a localhost HTTP service and a private TCP service, the other discovers and connects to them, the gateway publishes only the HTTP service, and an administrator revokes it without disturbing the private service. Demonstrate that the same applications work over the reference adapter and the chosen production transport. Record direct/relay performance, connection setup time, memory footprint and relay bandwidth, without promising targets before measurement.

## 17. Decisions and open questions

### Architectural decisions from the discussion

- Wanix Link is the umbrella for registry, transport, relay and public gateway; it is independently useful outside Grid.
- A service network, not a host-wide VPN. Node names and services are the user-facing addressing model.
- One initial server/trust domain, with direct node-to-node connections when practical. No mandatory full mesh.
- Hankoid / Wanix ID provides identity and authorization via generic contracts. Reachability, membership and resource authority are separate.
- Reuse Tailcat/Iroh-like transport rather than inventing cryptography and NAT traversal. Cloudflare Tunnel or other existing ingress can front the public gateway.
- `wanix.io` is hosted Grid infrastructure; `wanix.link` is a candidate hosted publication domain, not a hard-coded dependency of self-hosted networks.
- H9 and Run use named connections without inheriting the Link implementation or a specific transport. Registry metadata does not duplicate executor or task state.

### Proposed v1 choices, subject to review

- Go-first implementation, Tailcat feasibility spike and a direct TLS reference backend; optional Iroh adapter later.
- HTTP/JSON registry and SSE change feed; optional read-only 9P projection, no required mutable synthetic registry.
- Stable node/service IDs, one active fenced session per node, persistent aliases, leases and conditional writes.
- Separate connection authorization from discovery, with peer-bound service tickets and a small transport-independent stream preface. Explicit Link policy implementation until ID's general grant support is available.
- Shared HTTP gateway and wildcard ingress, not custom public reverse tunnels. No direct per-node public URL needed for private services.

### Remaining work before freezing the protocol

1. Validate Tailcat library's long-lived multi-peer listener, symmetric dialing, transport key proof, client identity reporting, PSK rotation/allowlists, relay admission, relay-only privacy and browser behavior. Determine which guarantees require a TLS inner channel. Pin upstream revision and measure resource costs. Evaluate Iroh if any are blockers.
2. Decide how transport proof challenges, caller session binding and ticket/key thumbprints work across adapters. Review cryptographic handshake and JWT profile against threat model; define test vectors and algorithm selection.
3. Set policy defaults: same-owner discovery, cross-user sharing, service admission, ephemeral browser enrollment and delegation. Decide how machine identity revocation and future Wanix ID grants map to Link's policy/events.
4. Finalize presence and session expiry profiles, clock-skew/freshness budget, connection renewal, event visibility and reconnect semantics. Measure browser throttling and idle connections.
5. Freeze the actual endpoint schema, API error envelope, stream frames and Go client types. Keep transport secrets opaque and separately authorized. Decide if any 9P registry projection is useful enough to build.
6. Validate hosted ingress constraints and costs, wildcard DNS/TLS, custom domain policy, name reuse, abuse handling and Public Suffix List options. Choose whether hosted publication is launched on `wanix.link`.
7. Design HA, regional relay selection, multiple-network UI and optional cross-network sharing only after the single-server design works. No implied federation in v1.

## References

Project design context:

- `Linking self-hosted Wanix servers to wanix.io.md` (Nov 28, 2026): original linking, delegated authority and public ingress sketch. This document replaces the custom public tunnel with a gateway over Link plus optional existing ingress infrastructure.
- `wanix-proc-placement.md` (Nov 29, 2026): peer-addressable nodes, 9P services and distributed execution. Link is only the connectivity layer.
- `wanix-grid-design.md`: system synthesis and desktop/mobile product roles.
- `hankoid-machine-identity.md`: proposed Phase 1 machine principal/enrollment, client credentials and revocation contracts.
- `wanix-run.md`: proposed executor/namespace protocol, `grid!node!service` examples and resource placement boundaries.

External implementation references (checked while drafting, not implementation commitments):

- [Tailcat README, including key management, addressing and stability](https://github.com/tailscale/tailcat): userspace Go connectivity, address secrets, client allowlists, DERP and experimental browser support. Upstream API/wire stability is not promised.
- [Tailscale DERP implementation](https://github.com/tailscale/tailscale/tree/main/derp): evaluate relay admission integration against the pinned version.
- [Iroh documentation](https://docs.rs/iroh/latest/iroh/) and [Iroh roadmap](https://www.iroh.computer/roadmap): alternative public-key endpoint and QUIC transport; validate platform capabilities.
- [Cloudflare Tunnel configuration file](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/configuration-file/) and [Tunnel fundamentals](https://developers.cloudflare.com/tunnel/concepts/): outbound connectors and wildcard ingress.
- [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel): optional public ingress with provider constraints.
- OAuth client credentials and token audience: [RFC 6749](https://www.rfc-editor.org/rfc/rfc6749), [RFC 7523](https://www.rfc-editor.org/rfc/rfc7523), [RFC 8707](https://www.rfc-editor.org/rfc/rfc8707). JWK thumbprints: [RFC 7638](https://www.rfc-editor.org/rfc/rfc7638). Access-token JWT profile: [RFC 9068](https://www.rfc-editor.org/rfc/rfc9068). Link connection tickets are a separate proposed token profile, not standard OAuth access tokens.
