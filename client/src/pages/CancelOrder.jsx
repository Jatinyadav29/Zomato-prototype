import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ordersApi } from "../api/endpoints";
import { ErrorState } from "../components/States";

const REASONS = [
  ["changed_mind", "I changed my mind"],
  ["ordered_by_mistake", "I ordered by mistake"],
  ["taking_too_long", "It’s taking too long"],
  ["other", "Other"],
];

export default function CancelOrder({ order }) {
  const [reason, setReason] = useState("");
  const navigate = useNavigate();
  const client = useQueryClient();
  const id = order._id;
  const queryKey = ["order", id];
  const cancel = useMutation({
    mutationFn: () => ordersApi.cancel(id, reason),
    onSuccess: async ({ order: updated }) => {
      await client.cancelQueries({ queryKey });
      // PATCH returns an unpopulated restaurant ID and no allowedActions.
      client.setQueryData(queryKey, { ...updated, restaurant: order.restaurant, allowedActions: [] });
      client.invalidateQueries({ queryKey: ["my-orders"] });
    },
    onError: (error) => {
      if (error.status === 409) {
        client.invalidateQueries({ queryKey });
        client.invalidateQueries({ queryKey: ["my-orders"] });
      }
    },
  });
  const conflict = cancel.error?.status === 409;
  const allowed = order.allowedActions?.includes("cancel") && !conflict;

  return (
    <div className="cancel-order">
      {conflict ? (
        <p role="alert">The order changed before we could cancel it. Cancellation is no longer available.</p>
      ) : !allowed ? (
        <p role="status">Cancellation is no longer available for this order.</p>
      ) : (
        <fieldset disabled={cancel.isPending}>
          <legend>Why are you cancelling?</legend>
          {REASONS.map(([value, label]) => (
            <label key={value}>
              <input type="radio" name="reason" value={value} checked={reason === value}
                onChange={() => setReason(value)} />
              {label}
            </label>
          ))}
        </fieldset>
      )}
      {cancel.error && !conflict && <ErrorState compact error={cancel.error} />}
      <div className="cancel-order__actions">
        <Link className="btn btn--ghost" to={`/orders/${id}`}>Back</Link>
        {allowed && (
          <button type="button" className="btn btn--ink" disabled={!reason || cancel.isPending}
            onClick={() => cancel.mutate(undefined, {
              onSuccess: () => navigate(`/orders/${id}`, { replace: true }),
            })}>
            {cancel.isPending ? "Cancelling…" : "Confirm cancellation"}
          </button>
        )}
      </div>
    </div>
  );
}
