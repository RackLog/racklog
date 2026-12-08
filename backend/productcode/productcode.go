// Package productcode reads what a manufacturer's code on a piece of gear
// says about it: above all its serial number, so that scanning the code finds
// the piece by the serial number stored with it.
//
// It knows
//   - GS1 element strings, as the scanner shows them ("(01)…(21)…") and raw
//     with group separators, as other apps store them,
//   - GS1 Digital Link URLs ("https://…/01/<GTIN>/21/<serial>"),
//   - the codes of SKYLOTEC ("//<part>++<serial>++<MM/YYYY>++<EAN>").
//
// It is strict on purpose: a string that is not exactly one of these, with
// valid check digits, says nothing. A scan records an inspection on the piece
// it finds, so a wrong guess costs more than none. The web app has the same
// rules in src/scanner/productCode.ts; both are tested with
// testdata/codes.json.
package productcode

import (
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

// Code is what a code says. Fields it does not say are empty.
type Code struct {
	// Format is "gs1" or "skylotec".
	Format string `json:"format"`
	Serial string `json:"serial"`
	// GTIN has 14 digits.
	GTIN  string `json:"gtin"`
	Batch string `json:"batch"`
	// Part is the manufacturer's part number.
	Part string `json:"part"`
	// Produced is the month of manufacture, YYYY-MM.
	Produced string `json:"produced"`
}

// Parse reads code. ok is false for anything that is not one of the formats
// the package knows.
func Parse(code string) (c Code, ok bool) {
	switch {
	case strings.HasPrefix(code, "("):
		return fromGS1(parseBracketed(code))
	case strings.HasPrefix(code, "//"):
		return parseSkylotec(code)
	case hasPrefixFold(code, "http://"), hasPrefixFold(code, "https://"):
		return fromGS1(parseDigitalLink(code))
	default:
		return fromGS1(parseRaw(code))
	}
}

// Serial is the serial number code names, or "".
func Serial(code string) string {
	c, _ := Parse(code)
	return c.Serial
}

const groupSeparator = '\x1d'

// element is one GS1 application identifier with its data.
type element struct{ ai, data string }

// aiDigits is how many digits the application identifiers starting with
// these two digits have; 0 for those GS1 does not use.
func aiDigits(prefix string) int {
	switch prefix {
	case "00", "01", "02", "03", "10", "11", "12", "13", "15", "16", "17", "20", "21", "22", "30", "37",
		"90", "91", "92", "93", "94", "95", "96", "97", "98", "99":
		return 2
	case "23", "24", "25", "40", "41", "42", "71":
		return 3
	case "31", "32", "33", "34", "35", "36", "39", "43", "70", "72", "80", "81", "82":
		return 4
	}
	return 0
}

// fixedLength is the length of the data of ai when GS1 fixes it, else 0.
// All of these are digits only.
func fixedLength(ai string) int {
	switch ai[:2] {
	case "00":
		return 18
	case "01", "02", "03":
		return 14
	case "11", "12", "13", "15", "16", "17":
		return 6
	case "20":
		return 2
	case "31", "32", "33", "34", "35", "36":
		return 6
	case "41":
		return 13
	}
	return 0
}

// maxLength is the longest data of a variable-length ai.
func maxLength(ai string) int {
	switch ai {
	case "10", "21", "22":
		return 20
	}
	if ai[0] == '9' {
		return 90
	}
	return 30
}

// gs1Characters are those GS1 allows in data (character set 82), without
// the brackets that mark identifiers in the scanner's form.
var gs1Characters = regexp.MustCompile(`^[!"%&'*+,\-./0-9:;<=>?A-Z_a-z]+$`)

// valid tells whether data is right for ai.
func valid(ai, data string) bool {
	if n := fixedLength(ai); n > 0 {
		return len(data) == n && digitsOnly(data)
	}
	return len(data) <= maxLength(ai) && gs1Characters.MatchString(data)
}

var bracketed = regexp.MustCompile(`^\((\d{2,4})\)([^()]*)`)

// parseBracketed reads the form the scanner shows: "(01)04012345678901(21)A1".
func parseBracketed(code string) []element {
	var list []element
	for rest := code; rest != ""; {
		m := bracketed.FindStringSubmatch(rest)
		if m == nil || aiDigits(m[1][:2]) != len(m[1]) || !valid(m[1], m[2]) {
			return nil
		}
		list = append(list, element{m[1], m[2]})
		rest = rest[len(m[0]):]
	}
	return list
}

// gs1Symbologies are the symbology identifiers that mark GS1 data: GS1-128,
// GS1 DataMatrix, GS1 QR code, GS1 DataBar and GS1 DotCode.
var gs1Symbologies = []string{"]C1", "]d2", "]Q3", "]e0", "]J1"}

// parseRaw reads an element string without brackets. It needs a group
// separator or a GS1 symbology identifier to tell it from a number that only
// looks like one.
func parseRaw(code string) []element {
	rest := code
	if strings.HasPrefix(code, "]") {
		marked := false
		for _, id := range gs1Symbologies {
			if after, ok := strings.CutPrefix(code, id); ok {
				rest, marked = after, true
			}
		}
		if !marked {
			return nil
		}
	} else if !strings.ContainsRune(code, groupSeparator) {
		return nil
	}
	rest = strings.TrimPrefix(rest, string(groupSeparator))

	var list []element
	for rest != "" {
		if len(rest) < 2 {
			return nil
		}
		n := aiDigits(rest[:2])
		if n == 0 || len(rest) < n || !digitsOnly(rest[:n]) {
			return nil
		}
		ai := rest[:n]
		rest = rest[n:]
		var data string
		if fixed := fixedLength(ai); fixed > 0 {
			if len(rest) < fixed {
				return nil
			}
			data, rest = rest[:fixed], rest[fixed:]
		} else if i := strings.IndexRune(rest, groupSeparator); i >= 0 {
			data, rest = rest[:i], rest[i:]
		} else {
			data, rest = rest, ""
		}
		if data == "" || !valid(ai, data) {
			return nil
		}
		list = append(list, element{ai, data})
		rest = strings.TrimPrefix(rest, string(groupSeparator))
	}
	return list
}

// parseDigitalLink reads a GS1 Digital Link URL: a path that ends in
// /01/<GTIN>, optionally followed by /22/…, /10/… and /21/… in that order.
// Of the query only the date of manufacture (11) is read.
func parseDigitalLink(code string) []element {
	u, err := url.Parse(code)
	if err != nil || u.Host == "" {
		return nil
	}
	segments := strings.Split(strings.Trim(u.EscapedPath(), "/"), "/")
	start := -1
	for i := 0; i+1 < len(segments); i++ {
		if segments[i] == "01" {
			start = i
			break
		}
	}
	if start < 0 || (len(segments)-start)%2 != 0 {
		return nil
	}

	gtin := segments[start+1]
	if n := len(gtin); n == 8 || n == 12 || n == 13 {
		gtin = strings.Repeat("0", 14-n) + gtin
	}
	list := []element{{"01", gtin}}
	// Each qualifier at most once and in the order GS1 gives them.
	rank := map[string]int{"22": 1, "10": 2, "21": 3}
	last := 0
	for i := start + 2; i < len(segments); i += 2 {
		data, err := url.PathUnescape(segments[i+1])
		if r := rank[segments[i]]; r > last && err == nil {
			list = append(list, element{segments[i], data})
			last = r
		} else {
			return nil
		}
	}
	if made := u.Query().Get("11"); made != "" {
		list = append(list, element{"11", made})
	}
	for _, e := range list {
		if !valid(e.ai, e.data) {
			return nil
		}
	}
	return list
}

// fromGS1 makes a Code of the elements, if they are a sound GS1 code.
func fromGS1(list []element) (Code, bool) {
	if len(list) == 0 {
		return Code{}, false
	}
	c := Code{Format: "gs1"}
	seen := map[string]bool{}
	for _, e := range list {
		if seen[e.ai] {
			return Code{}, false
		}
		seen[e.ai] = true
		switch e.ai {
		case "01":
			if !checkDigitOK(e.data) {
				return Code{}, false
			}
			c.GTIN = e.data
		case "10":
			c.Batch = e.data
		case "21":
			c.Serial = e.data
		case "11":
			month, err := strconv.Atoi(e.data[2:4])
			if err != nil || month < 1 || month > 12 {
				return Code{}, false
			}
			c.Produced = "20" + e.data[:2] + "-" + e.data[2:4]
		}
	}
	return c, true
}

var skylotec = regexp.MustCompile(`^//([^+]+)\+\+([0-9A-Za-z][0-9A-Za-z-]*)\+\+(?:(0[1-9]|1[0-2])/)?((?:19|20)\d\d)\+\+(\d{13})$`)

// parseSkylotec reads "//A-041++123456-001++10/2020++4012345000016": part
// number, serial number, month (or only year) of manufacture and EAN.
func parseSkylotec(code string) (Code, bool) {
	m := skylotec.FindStringSubmatch(code)
	if m == nil || !checkDigitOK(m[5]) {
		return Code{}, false
	}
	c := Code{Format: "skylotec", Part: m[1], Serial: m[2], GTIN: "0" + m[5]}
	if m[3] != "" {
		c.Produced = m[4] + "-" + m[3]
	}
	return c, true
}

// checkDigitOK tells whether the last digit of a GTIN or EAN is right.
func checkDigitOK(number string) bool {
	if number == "" || !digitsOnly(number) {
		return false
	}
	sum := 0
	for i := len(number) - 2; i >= 0; i-- {
		weight := 1
		if (len(number)-2-i)%2 == 0 {
			weight = 3
		}
		sum += int(number[i]-'0') * weight
	}
	return (10-sum%10)%10 == int(number[len(number)-1]-'0')
}

func digitsOnly(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return s != ""
}

func hasPrefixFold(s, prefix string) bool {
	return len(s) >= len(prefix) && strings.EqualFold(s[:len(prefix)], prefix)
}
