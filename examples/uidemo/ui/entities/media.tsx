import {
  Mail,
  Ticket,
  Coins,
  NotebookPen,
  Stamp,
  Flower2,
  Send,
  Coffee,
  Droplet,
  Medal,
} from 'lucide-react'
import { crew, type Item } from '../../content'
export const art = import.meta.glob('../../art/*.webp', {
  eager: true,
  query: '?inline',
  import: 'default',
}) as Record<string, string>
export const src = (name: number | string) => art['../../art/' + name + '.webp']
export function Portrait({ id, full = false }: { id: number; full?: boolean }) {
  return (
    <span className={full ? 'figure' : 'portrait'}>
      <img alt={crew[id].name} draggable={false} src={src(id)} />
    </span>
  )
}
export function ItemIcon({ item }: { item: Item }) {
  const Icon =
    {
      ticket: Ticket,
      coin: Coins,
      ink: Droplet,
      stamp: Stamp,
      book: NotebookPen,
      invite: Send,
      tea: Coffee,
      seal: Medal,
      flower: Flower2,
    }[item] ?? Mail
  return <Icon aria-hidden />
}
