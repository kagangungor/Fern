import type { ReactNode } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type Modifier,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, RotateCcw } from "lucide-react";

const restrictToVertical: Modifier = ({ transform }) => ({
  ...transform,
  x: 0,
});

type Props = {
  ids: readonly string[];
  label: (id: string) => string;
  icon?: (id: string) => ReactNode;
  onReorder: (ids: string[]) => void;
  onReset?: () => void;
  resetLabel?: string;
  enabled?: (id: string) => boolean;
  onToggle?: (id: string) => void;
  showPosition?: boolean;
};

function Row({
  id,
  label,
  icon,
  position,
  showPosition,
  enabled,
  onToggle,
}: {
  id: string;
  label: string;
  icon?: ReactNode;
  position: number;
  showPosition: boolean;
  enabled?: boolean;
  onToggle?: () => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: CSS.Translate.toString(transform),
    transition: isDragging ? "none" : transition,
    zIndex: isDragging ? 5 : undefined,
  };
  return (
    <div ref={setNodeRef} style={style} className={`panel-order-item${isDragging ? " dragging" : ""}${enabled === false ? " off" : ""}`}>
      <button ref={setActivatorNodeRef} type="button" className="panel-order-grip" aria-label={label} {...attributes} {...listeners}>
        <GripVertical size={14} strokeWidth={2} />
      </button>
      {icon && <span className="panel-order-icon">{icon}</span>}
      <span className="panel-order-name">{label}</span>
      {onToggle && (
        <label className="toggle-switch panel-order-toggle">
          <input type="checkbox" checked={enabled !== false} onChange={onToggle} aria-label={label} />
          <span className="slider"></span>
        </label>
      )}
      {showPosition && <span className="panel-order-position">{position}</span>}
    </div>
  );
}

export function OrderList({ ids, label, icon, onReorder, onReset, resetLabel, enabled, onToggle, showPosition = true }: Props) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const list = [...ids];

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    onReorder(arrayMove(list, list.indexOf(String(active.id)), list.indexOf(String(over.id))));
  };

  return (
    <div className="panel-order-list">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToVertical]}
        autoScroll={{ layoutShiftCompensation: false, threshold: { x: 0, y: 0.12 } }}
        onDragEnd={onDragEnd}
      >
        <SortableContext items={list} strategy={verticalListSortingStrategy}>
          {list.map((id, index) => (
            <Row
              key={id}
              id={id}
              label={label(id)}
              icon={icon?.(id)}
              position={index + 1}
              showPosition={showPosition}
              enabled={enabled?.(id)}
              onToggle={onToggle ? () => onToggle(id) : undefined}
            />
          ))}
        </SortableContext>
      </DndContext>
      {onReset && (
        <button type="button" className="panel-order-reset" onClick={onReset}>
          <RotateCcw size={12} />
          {resetLabel}
        </button>
      )}
    </div>
  );
}
