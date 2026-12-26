"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { useState, type FormEvent } from "react";
import { api } from "@/convex/_generated/api";
import { ConfirmButton } from "./confirm-button";
import { CATEGORIES, CONDITIONS, type Category, type Condition } from "./format";
import { useAction } from "./hooks";
import { Badge, Button, Card, CardList, Empty, ErrorText, Field, inputClass, Loading } from "./ui";

type Listing = FunctionReturnType<typeof api.tools.listMine>[number];
type ToolFields = FunctionArgs<typeof api.tools.create>;

const BLANK: ToolFields = { name: "", category: "hand-tools", condition: "good", description: "" };

export function MyListings() {
  const listings = useQuery(api.tools.listMine);
  const create = useMutation(api.tools.create);
  const [isAdding, setIsAdding] = useState(false);

  if (!listings) return <Loading />;
  return (
    <div className="space-y-4">
      {isAdding ? (
        <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
          <ToolForm
            initial={BLANK}
            submitLabel="Add tool"
            onSave={create}
            onClose={() => setIsAdding(false)}
          />
        </div>
      ) : (
        <Button onClick={() => setIsAdding(true)}>Add a tool</Button>
      )}
      {listings.length === 0 ? (
        <Empty>You have not listed any tools yet.</Empty>
      ) : (
        <CardList>
          {listings.map((tool) => (
            <ListingCard key={tool._id} tool={tool} />
          ))}
        </CardList>
      )}
    </div>
  );
}

function ListingCard({ tool }: { tool: Listing }) {
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [isEditing, setIsEditing] = useState(false);
  const { _id: toolId, ...fields } = tool;

  if (isEditing) {
    return (
      <Card>
        <ToolForm
          initial={fields}
          submitLabel="Save changes"
          onSave={(input) => update({ toolId, ...input })}
          onClose={() => setIsEditing(false)}
        />
      </Card>
    );
  }
  return (
    <Card>
      <h3 className="font-medium">{tool.name}</h3>
      <div className="flex flex-wrap gap-1">
        <Badge>{CATEGORIES[tool.category]}</Badge>
        <Badge>{CONDITIONS[tool.condition]}</Badge>
      </div>
      {tool.description && <p className="text-sm">{tool.description}</p>}
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => setIsEditing(true)}>
          Edit
        </Button>
        <ConfirmButton
          label="Delete"
          question={`Delete “${tool.name}”?`}
          detail="It will no longer be listed, and any pending requests will be declined."
          onConfirm={() => remove({ toolId })}
        />
      </div>
    </Card>
  );
}

function ToolForm({
  initial,
  submitLabel,
  onSave,
  onClose,
}: {
  initial: ToolFields;
  submitLabel: string;
  onSave: (fields: ToolFields) => Promise<unknown>;
  onClose: () => void;
}) {
  const [fields, setFields] = useState(initial);
  const { pending, error, run } = useAction();
  const set = (changes: Partial<ToolFields>) => setFields({ ...fields, ...changes });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await run(() => onSave(fields))) onClose();
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label="Name">
        <input
          required
          autoFocus
          minLength={2}
          maxLength={80}
          className={inputClass}
          value={fields.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </Field>
      <Field label="Category">
        <select
          className={inputClass}
          value={fields.category}
          onChange={(e) => set({ category: e.target.value as Category })}
        >
          {Object.entries(CATEGORIES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Condition">
        <select
          className={inputClass}
          value={fields.condition}
          onChange={(e) => set({ condition: e.target.value as Condition })}
        >
          {Object.entries(CONDITIONS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Description (optional)">
        <textarea
          rows={3}
          maxLength={500}
          className={inputClass}
          value={fields.description}
          onChange={(e) => set({ description: e.target.value })}
        />
      </Field>
      <ErrorText>{error}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
