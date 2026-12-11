import { ChevronDown, ChevronRight, X } from "lucide-react";
import { Fragment, useState } from "react";

import type { GraphEdge, GraphNode, NodeSchema } from "../../types";

import AttributesForm from "./attributes";
import EdgesList from "./edges";
import DeleteNodeButton from "./delete-node";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";
import { cn } from "~/lib/utils";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";

/** Attributes listed on the card before "Attributes" is expanded. */
const MAX_PREVIEW_ATTRIBUTES = 4;

export default function NodeMetadata({
  node,
  nodeSchema,
  outgoingEdges,
  degree,
  directed,
  onClose,
  className,
}: {
  node: GraphNode;
  nodeSchema: NodeSchema;
  outgoingEdges: [GraphNode, GraphEdge][];
  /** Every edge touching the node, in either direction. */
  degree: number;
  directed: boolean;
  onClose: () => void;
  className?: string;
}) {
  const [isAttributeExpanded, setIsAttributeExpanded] = useState(false);
  const [isEdgesExpanded, setIsEdgesExpanded] = useState(false);
  const previewAttributes = Object.entries(node.attributes ?? {})
    .filter(
      ([, value]) => value !== null && value !== undefined && value !== ""
    )
    .slice(0, MAX_PREVIEW_ATTRIBUTES)
    .map(([key, value]) => [key, String(value)] as const);

  return (
    <Card
      className={cn(
        "absolute bottom-18 right-4 w-74 max-h-3/5 z-50 flex flex-col",
        className
      )}
    >
      <CardHeader className="px-4">
        <CardTitle className="truncate">
          Node {String(node._primaryKeyValue)}
        </CardTitle>
        <CardDescription className="truncate">
          {node.tableName} · {degree.toLocaleString()}{" "}
          {degree === 1 ? "edge" : "edges"}
        </CardDescription>
        <CardAction className="flex items-center">
          <DeleteNodeButton node={node} onClose={onClose} />
          <Button
            variant="ghost"
            onClick={onClose}
            size="sm"
            title="Close"
            aria-label="Close"
          >
            <X />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col overflow-y-auto gap-2 px-3">
        {/* A few attributes at a glance; all of them are under Attributes. */}
        {previewAttributes.length > 0 && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-2 text-sm">
            {previewAttributes.map(([key, value]) => (
              <Fragment key={key}>
                <dt className="text-typography-secondary">{key}</dt>
                <dd className="truncate text-right font-medium" title={value}>
                  {value}
                </dd>
              </Fragment>
            ))}
          </dl>
        )}
        {/* Node attributes */}
        <Collapsible
          open={isAttributeExpanded}
          onOpenChange={setIsAttributeExpanded}
        >
          <CollapsibleTrigger className="py-1 px-2 w-full flex items-center justify-between rounded-md duration-150 hover:bg-neutral-low">
            Attributes
            <span className="ml-auto text-muted-foreground">
              {isAttributeExpanded ? <ChevronDown /> : <ChevronRight />}
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent className="py-1 px-2 space-y-4 flex flex-col mt-4">
            <AttributesForm node={node} nodeSchema={nodeSchema} />
          </CollapsibleContent>
        </Collapsible>
        {/* Node edges */}
        <Collapsible open={isEdgesExpanded} onOpenChange={setIsEdgesExpanded}>
          <CollapsibleTrigger className="py-1 px-2 w-full flex items-center justify-between rounded-md duration-150 hover:bg-neutral-low">
            Edges
            <span className="ml-auto text-muted-foreground">
              {isEdgesExpanded ? <ChevronDown /> : <ChevronRight />}
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent className="py-1 px-2 space-y-4 flex flex-col mt-4">
            <EdgesList
              node={node}
              outgoingEdges={outgoingEdges}
              directed={directed}
              onClose={onClose}
            />
          </CollapsibleContent>
        </Collapsible>
      </CardContent>
    </Card>
  );
}
