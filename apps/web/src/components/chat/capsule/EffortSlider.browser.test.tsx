import { expect, it, vi } from "vite-plus/test";
import { render } from "../../../../test/render";
import { EffortSlider } from "./EffortSlider";
import { defaultSettings } from "./effortEngine";

it("五档滑条快速拖到一半立即松手时选中索引 2", async () => {
  const choose = vi.fn();
  const levels = ["a", "b", "c", "d", "e"].map((id) => ({ id, label: id, isDefault: false }));
  await using screen = await render(
    <EffortSlider
      bar={{
        modelName: "test",
        accentColor: null,
        levels,
        selectedId: "a",
        locked: false,
        lockedReason: null,
        disabled: false,
      }}
      settings={defaultSettings}
      onChoose={choose}
    />,
  );
  const slider = screen.getByRole("slider").element();
  vi.spyOn(slider, "setPointerCapture").mockImplementation(() => {});
  vi.spyOn(slider, "hasPointerCapture").mockReturnValue(true);
  const { left, width } = slider.getBoundingClientRect();
  for (const type of ["pointerdown", "pointermove", "pointerup"]) {
    const event = new PointerEvent(type, {
      bubbles: true,
      isPrimary: true,
      clientX: left + (type === "pointerdown" ? 12 : width / 2),
    });
    Object.defineProperty(event, "timeStamp", { value: type === "pointerdown" ? 0 : 90 });
    slider.dispatchEvent(event);
  }
  expect(choose).toHaveBeenCalledExactlyOnceWith("c");
});
