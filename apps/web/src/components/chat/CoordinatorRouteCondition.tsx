import {
  COORDINATOR_CONDITIONAL_ROUTE_CONDITION_MAX_LENGTH,
  type CoordinatorConditionalRoute,
} from "@raylane/contracts";
import {
  SPECIALIST_ROLES,
  specialistCondition,
  specialistRole,
  type SpecialistRole,
} from "@raylane/shared/coordinatorSpecialists";
import { useGT } from "gt-react";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

export function CoordinatorRouteCondition({
  route,
  routes,
  index,
  onChange,
  disabled,
  compact = false,
}: {
  readonly route: CoordinatorConditionalRoute;
  readonly routes: ReadonlyArray<CoordinatorConditionalRoute>;
  readonly index: number;
  readonly onChange: (condition: string) => void;
  readonly disabled?: boolean | undefined;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const role = specialistRole(route.condition);
  const body = specialistCondition(route.condition);
  const max = COORDINATOR_CONDITIONAL_ROUTE_CONDITION_MAX_LENGTH;
  const prefix = compact
    ? "coordinator-conditional-route"
    : "coordinator-template-conditional-route";
  const labels = {
    manual: gt("Prompt only"),
    visual: gt("Visual critique"),
    engineering: gt("Engineering"),
    reasoning: gt("Expert reasoning"),
  };
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
      <Select<SpecialistRole | "manual">
        value={role ?? "manual"}
        disabled={disabled}
        onValueChange={(value: SpecialistRole | "manual" | null) => {
          if (value) onChange(specialistCondition(body, value === "manual" ? undefined : value));
        }}
      >
        <SelectTrigger
          size="sm"
          aria-label={gt("Specialist role {index}", { index: index + 1 })}
          data-testid={prefix + "-role-" + index}
          className="max-w-full"
        >
          <SelectValue>{labels[role ?? "manual"]}</SelectValue>
        </SelectTrigger>
        <SelectPopup align="start" alignItemWithTrigger={false}>
          <SelectItem value="manual">{labels.manual}</SelectItem>
          {SPECIALIST_ROLES.map((item) => (
            <SelectItem
              key={item}
              value={item}
              data-testid={prefix + "-role-" + index + "-" + item}
              disabled={
                specialistCondition(body, item).length > max ||
                routes.some(
                  (other) =>
                    other.id !== route.id &&
                    other.enabled &&
                    specialistRole(other.condition) === item,
                )
              }
            >
              {labels[item]}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <Input
        size={compact ? "compact" : "sm"}
        maxLength={max - specialistCondition("", role).length}
        value={body}
        disabled={disabled}
        placeholder={gt("e.g. UI aesthetics / 0-to-1 gameplay ideation / art style")}
        aria-label={gt("Route condition {index}", { index: index + 1 })}
        data-testid={prefix + "-condition-" + index}
        className="min-w-28 flex-1"
        onChange={(event) => onChange(specialistCondition(event.target.value, role))}
      />
    </div>
  );
}
