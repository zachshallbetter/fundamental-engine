import { diffModel, formatValue } from '@githubnext/projections-sdk/kit'
import {
  CardGrid, ContentView, EmptyDomain, EntityCard, Field, Fields, Group,
  Identifier, RelationshipItem, RelationshipList, ValueChange,
} from '@githubnext/projections-sdk/kit/react'
import type { RendererProps, ViewOptions } from '@githubnext/projections-sdk/kit/react'

export const options: ViewOptions = {
  scope: { layout: 'subset' },
  nouns: { job: { singular: 'check', plural: 'checks' }, trigger: false },
}

const groups = [
  ['added', 'Added checks'],
  ['removed', 'Removed checks'],
  ['modified', 'Changed checks'],
  ['unchanged', 'Related checks'],
] as const

const fields = [
  ['if', 'Runs when'],
  ['runsOn', 'Runner'],
  ['timeoutMinutes', 'Timeout (minutes)'],
] as const

export function View({ model, selectedId, onSelect, emphasis }: RendererProps) {
  const diff = diffModel(model)
  const jobs = diff.entities.filter(item => item.entity.kind === 'job')
  if (!jobs.length) return <EmptyDomain>No CI checks in this view.</EmptyDomain>

  return (
    <ContentView>
      {groups.map(([status, title]) => {
        const matches = jobs.filter(item => item.change === status)
        if (!matches.length) return null
        return (
          <Group key={status} title={title} icon="job">
            <CardGrid>
              {matches.map(item => {
                const prerequisites = diff.relationships.filter(part =>
                  part.to === item.id && part.relationship.kind === 'precedes')
                const label = item.fields.find(field => field.source === 'entity' && field.key === 'label')

                return (
                  <EntityCard key={item.id} id={item.id} identifier={item.entity.id}
                    label={label
                      ? <ValueChange layout="inline" before={formatValue(label.before)} after={formatValue(label.after)} />
                      : item.entity.label}
                    selected={selectedId === item.id} onSelect={onSelect}
                    change={item.row} mark={item.change} emphasis={emphasis(item.row)}>
                    <Fields>
                      {fields.map(([key, name]) => {
                        const change = item.fields.find(field => field.source === 'data' && field.key === key)
                        const value = item.entity.data?.[key]
                        const display = (input: unknown) =>
                          key === 'if' && input == null ? 'Default GitHub Actions behavior' : formatValue(input)
                        if (!change && value == null && key !== 'if') return null

                        return (
                          <Field key={key} name={name} font="text">
                            {change
                              ? <ValueChange before={display(change.before)} after={display(change.after)} />
                              : <Identifier>{display(value)}</Identifier>}
                          </Field>
                        )
                      })}
                    </Fields>
                    {prerequisites.length > 0 && (
                      <RelationshipList>
                        {prerequisites.map(part => (
                          <RelationshipItem key={part.key} id={part.id} onSelect={onSelect}
                            selected={selectedId === part.id} mark={part.change} emphasis={emphasis(part.row)}>
                            Needs <Identifier>{diff.entity(part.from)?.entity.label ?? part.from}</Identifier>
                          </RelationshipItem>
                        ))}
                      </RelationshipList>
                    )}
                  </EntityCard>
                )
              })}
            </CardGrid>
          </Group>
        )
      })}
    </ContentView>
  )
}
