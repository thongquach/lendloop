"use client";

import { useId, useRef } from "react";
import { useAction } from "./hooks";
import { Button, ErrorText, Muted } from "./ui";

export function ConfirmButton({
  label,
  question,
  detail,
  onConfirm,
}: {
  label: string;
  question: string;
  detail: string;
  onConfirm: () => Promise<unknown>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { pending, error, run, reset } = useAction();

  return (
    <>
      <Button
        variant="danger"
        onClick={() => {
          reset();
          dialog.current?.showModal();
        }}
      >
        {label}
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="m-auto w-[min(24rem,calc(100%-2rem))] rounded-xl border border-zinc-200 bg-white p-5 text-inherit backdrop:bg-black/50 dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="space-y-3">
          <h3 id={titleId} className="font-semibold">
            {question}
          </h3>
          <Muted>{detail}</Muted>
          <ErrorText>{error}</ErrorText>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => dialog.current?.close()}>
              Keep it
            </Button>
            <Button
              variant="danger"
              disabled={pending}
              onClick={async () => {
                if (await run(onConfirm)) dialog.current?.close();
              }}
            >
              {pending ? "Working…" : label}
            </Button>
          </div>
        </div>
      </dialog>
    </>
  );
}
