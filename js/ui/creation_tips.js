// The walkthrough receives placement events before the enclosure prompt closes.
export function watchCreationTips(events, stage, withdraw) {
  const previous = {door:"room", furnish:"door", item:"furnish"};
  events.addEventListener("planner-room-declined", () => {
    if (stage() === "door") withdraw("room");
  });
  events.addEventListener("plan-undo", () => {
    const prior = previous[stage()];
    if (prior) withdraw(prior);
  });
}
