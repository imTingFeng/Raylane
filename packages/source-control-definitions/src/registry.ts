import { makeSourceControlDefinitionRegistry } from "@raylane/source-control-core/shared/definition";
import * as GitHub from "@raylane/source-control-github/shared/definition";
import * as GitLab from "@raylane/source-control-gitlab/shared/definition";

/**
 * Default-bundled SCM host definitions (GitHub & GitLab).
 * GitHub stays first as the client default for unknown hosts.
 */
export const builtInSourceControlDefinitions = makeSourceControlDefinitionRegistry(
  [GitHub.definition, GitLab.definition],
  {
    claimChangeRequestUrlsFirst: [],
    recognizeRemotesIn: [GitHub.definition.kind, GitLab.definition.kind],
  },
);
