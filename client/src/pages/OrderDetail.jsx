import { useEffect } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ordersApi } from "../api/endpoints";
import { ErrorState, PageLoader } from "../components/States";
import { formatINR, PAYMENT_LABEL, STATUS_LABEL } from "../lib/constants";
import { CancellationNotice } from "./Orders";
import CancelOrder from "./CancelOrder";

function isActive(order) {
  return order?.status === "placed" || order?.status === "preparing";
}

function OrderSummary({ order }) {
  const { restaurant, status } = order;
  return (
    <article className="order-summary">
      <header>
        <div>
          <h2 className="display">{restaurant?.name || "Restaurant"}</h2>
          <p className="muted">{restaurant?.area}</p>
        </div>
        <strong role="status">{STATUS_LABEL[status]}</strong>
      </header>
      {status === "cancelled" && <CancellationNotice cancelledBy={order.cancelledBy} />}
      <ul aria-label="Order items">
        {order.items.map((item, index) => (
          <li key={index}>
            <span>{item.quantity} × {item.name}</span>
            <span>{formatINR(item.price * item.quantity)}</span>
          </li>
        ))}
      </ul>
      <p><b>Total</b><b>{formatINR(order.totalAmount)}</b></p>
      <p>Payment method <span>{PAYMENT_LABEL[order.paymentMethod]}</span></p>
    </article>
  );
}

export default function OrderDetail({ cancelPage = false }) {
  const { id } = useParams();
  const { data: order, error, refetch } = useQuery({
    queryKey: ["order", id],
    queryFn: async ({ signal }) => (await ordersApi.get(id, signal)).order,
    staleTime: 0,
    retry: false,
    refetchInterval: (query) => isActive(query.state.data) ? 15_000 : false,
  });

  const active = isActive(order);
  useEffect(() => {
    if (!active) return;
    function refresh() {
      if (!document.hidden) refetch({ cancelRefetch: false });
    }
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active, refetch]);

  if (!order || error?.status === 404) {
    return error ? <ErrorState error={error} onRetry={refetch} /> : <PageLoader label="Loading order" />;
  }

  return (
    <section className="orders order-detail wrap">
      <Link className="back-link" to="/orders">← My orders</Link>
      <h1 className="display">{cancelPage ? "Cancel order" : "Order"} FH-{order._id.slice(-8)}</h1>
      {error && (
        <div className="order-warning" role="alert">
          Couldn’t refresh. These details may be out of date.
          <button className="btn btn--sm btn--ghost" onClick={() => refetch()}>Retry</button>
        </div>
      )}
      <OrderSummary order={order} />
      {cancelPage ? (
        <CancelOrder key={id} order={order} />
      ) : order.allowedActions?.includes("cancel") && (
        <Link className="btn btn--danger order-cancel-link" to={`/orders/${id}/cancel`}>Cancel order</Link>
      )}
    </section>
  );
}
