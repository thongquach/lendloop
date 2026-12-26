"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState, type FormEvent } from "react";
import { api } from "@/convex/_generated/api";
import { MAX_LOAN_DAYS } from "@/convex/lib/dates";
import { addDays, CATEGORIES, CONDITIONS, formatPeriod, localDay, type Category } from "./format";
import { useAction, useDisclosure, useNow } from "./hooks";
import {
  Badge,
  Button,
  Card,
  CardList,
  Empty,
  ErrorText,
  Field,
  inputClass,
  Loading,
  Muted,
} from "./ui";

type Tool = FunctionReturnType<typeof api.tools.list>[number];

export function Browse() {
  const [category, setCategory] = useState<Category | "">("");
  const today = localDay(useNow());
  const tools = useQuery(api.tools.list, { today, category: category || undefined });

  return (
    <>
      <div className="mb-4 max-w-xs">
        <Field label="Category">
          <select
            className={inputClass}
            value={category}
            onChange={(e) => setCategory(e.target.value as Category | "")}
          >
            <option value="">All categories</option>
            {Object.entries(CATEGORIES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {!tools ? (
        <Loading />
      ) : tools.length === 0 ? (
        <Empty>{category ? "No tools in this category yet." : "No tools listed yet."}</Empty>
      ) : (
        <CardList>
          {tools.map((tool) => (
            <ToolCard key={tool._id} tool={tool} today={today} />
          ))}
        </CardList>
      )}
    </>
  );
}

function ToolCard({ tool, today }: { tool: Tool; today: string }) {
  const form = useDisclosure();
  const [isSent, setIsSent] = useState(false);

  return (
    <Card>
      <h3 className="font-medium">{tool.name}</h3>
      <div className="flex flex-wrap gap-1">
        <Badge tone={tool.isAvailable ? "good" : "warn"}>
          {tool.isAvailable ? "Available" : "On loan"}
        </Badge>
        <Badge>{CATEGORIES[tool.category]}</Badge>
        <Badge>{CONDITIONS[tool.condition]}</Badge>
      </div>
      {tool.description && <p className="text-sm">{tool.description}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Muted>{tool.isMine ? "Your listing" : `Lent by ${tool.ownerName}`}</Muted>
        {tool.ownerIsTrusted && <Badge tone="good">✓ Trusted Lender</Badge>}
      </div>
      {tool.bookedPeriods.length > 0 && (
        <div className="text-sm text-zinc-600 dark:text-zinc-400">
          Booked:
          <ul>
            {tool.bookedPeriods.map((period) => (
              <li key={period.startDate}>
                {formatPeriod(period)}
                {period.endDate < today && " (overdue, not returned yet)"}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!tool.isMine &&
        (form.isOpen ? (
          <RequestForm
            toolId={tool._id}
            today={today}
            onCancel={form.close}
            onSent={() => {
              setIsSent(true);
              form.close();
            }}
          />
        ) : (
          <>
            {isSent && (
              <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
                Request sent. Follow it under My requests.
              </p>
            )}
            <Button
              onClick={() => {
                setIsSent(false);
                form.open();
              }}
              {...form.openerProps}
            >
              Request to borrow
            </Button>
          </>
        ))}
    </Card>
  );
}

function RequestForm({
  toolId,
  today,
  onCancel,
  onSent,
}: {
  toolId: Tool["_id"];
  today: string;
  onCancel: () => void;
  onSent: () => void;
}) {
  const request = useMutation(api.loans.request);
  const { pending, error, run } = useAction();
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await run(() => request({ toolId, startDate, endDate }))) onSent();
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <Field label="From">
        <input
          type="date"
          required
          autoFocus
          className={inputClass}
          min={today}
          value={startDate}
          onChange={(e) => {
            setStartDate(e.target.value);
            if (endDate < e.target.value) setEndDate(e.target.value);
          }}
        />
      </Field>
      <Field label="Until">
        <input
          type="date"
          required
          className={inputClass}
          min={startDate || today}
          max={startDate ? addDays(startDate, MAX_LOAN_DAYS - 1) : undefined}
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
        />
      </Field>
      <ErrorText>{error}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Sending…" : "Send request"}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Close
        </Button>
      </div>
    </form>
  );
}
