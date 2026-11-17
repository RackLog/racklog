import { TextField, type TextFieldProps } from '../ui'
import { TagScanButtons } from './TagScanButtons'

export interface TagFieldProps extends TextFieldProps {
  /**
   * Called with a tag that was scanned or read by NFC. Without it, a scanned
   * tag is put into the field like typed text.
   */
  onScan?: (tag: string) => void
}

/**
 * Text field for a tag ID that can also be filled by scanning a code or
 * reading an NFC tag.
 */
export function TagField({ onScan, ...field }: TagFieldProps) {
  return (
    <div className="tag-field">
      <TextField
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        icon="sell"
        {...field}
      />
      <div className="tag-field-buttons">
        <TagScanButtons compact onTag={onScan ?? field.onChange} />
      </div>
    </div>
  )
}
