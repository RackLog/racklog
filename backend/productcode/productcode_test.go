package productcode

import (
	"encoding/json"
	"os"
	"testing"
)

// The cases are shared with the web app's copy of these rules.
func TestCodes(t *testing.T) {
	data, err := os.ReadFile("testdata/codes.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name string
		Code string
		Want *Code
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	for _, tc := range cases {
		t.Run(tc.Name, func(t *testing.T) {
			got, ok := Parse(tc.Code)
			switch {
			case tc.Want == nil && ok:
				t.Errorf("Parse(%q) = %+v, want nothing", tc.Code, got)
			case tc.Want != nil && !ok:
				t.Errorf("Parse(%q) found nothing, want %+v", tc.Code, *tc.Want)
			case tc.Want != nil && got != *tc.Want:
				t.Errorf("Parse(%q) = %+v, want %+v", tc.Code, got, *tc.Want)
			}
			if want := ""; tc.Want != nil {
				want = tc.Want.Serial
				if s := Serial(tc.Code); s != want {
					t.Errorf("Serial(%q) = %q, want %q", tc.Code, s, want)
				}
			}
		})
	}
}

func TestCheckDigit(t *testing.T) {
	for number, want := range map[string]bool{
		"4012345000016":  true,
		"04012345678901": true,
		"96385074":       true,
		"4012345000017":  false,
		"":               false,
		"40123450000x6":  false,
	} {
		if got := checkDigitOK(number); got != want {
			t.Errorf("checkDigitOK(%q) = %v", number, got)
		}
	}
}
