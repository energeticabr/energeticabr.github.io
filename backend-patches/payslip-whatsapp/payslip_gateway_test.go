package main

import (
	"context"
	"errors"
	"reflect"
	"testing"

	"go.mau.fi/whatsmeow/types"
)

func TestPayslipDestinationUsesWhatsAppConfirmedBrazilianAlias(t *testing.T) {
	const full = "5531998765432"
	const legacy = "553198765432"
	legacyAccount := types.NewJID("123456789123", types.HiddenUserServer)
	exactAccount := types.NewJID("234567891234", types.HiddenUserServer)
	lookup := func(results ...types.IsOnWhatsAppResponse) func(context.Context, []string) ([]types.IsOnWhatsAppResponse, error) {
		return func(_ context.Context, numbers []string) ([]types.IsOnWhatsAppResponse, error) {
			if !reflect.DeepEqual(numbers, []string{"+" + full, "+" + legacy}) {
				t.Fatalf("lookup candidates = %v", numbers)
			}
			return results, nil
		}
	}
	alternate := types.IsOnWhatsAppResponse{Query: "+" + legacy, IsIn: true, JID: legacyAccount}
	exact := types.IsOnWhatsAppResponse{Query: "+" + full, IsIn: true, JID: exactAccount}
	unrelated := types.IsOnWhatsAppResponse{Query: "+" + full, IsIn: true,
		JID: types.NewJID("553188765432", types.DefaultUserServer)}
	for _, test := range []struct {
		name    string
		results []types.IsOnWhatsAppResponse
		want    types.JID
	}{
		{"legacy alias", []types.IsOnWhatsAppResponse{alternate}, legacyAccount},
		{"exact registered number wins", []types.IsOnWhatsAppResponse{alternate, exact}, exactAccount},
		{"no positive result", nil, types.EmptyJID},
		{"unexpected canonical phone", []types.IsOnWhatsAppResponse{unrelated}, types.EmptyJID},
		{"ambiguous exact response", []types.IsOnWhatsAppResponse{alternate, exact,
			{Query: "+" + full, IsIn: true, JID: legacyAccount}}, types.EmptyJID},
	} {
		t.Run(test.name, func(t *testing.T) {
			got, err := payslipDestination(context.Background(), full, lookup(test.results...))
			if err != nil || got != test.want {
				t.Fatalf("destination = %v, %v, want %v", got, err, test.want)
			}
		})
	}
}

func TestPayslipLookupDoesNotTryAliasForLandlineOrHideLookupFailure(t *testing.T) {
	want := errors.New("lookup disconnected")
	_, err := payslipDestination(context.Background(), "553132345678",
		func(_ context.Context, numbers []string) ([]types.IsOnWhatsAppResponse, error) {
			if !reflect.DeepEqual(numbers, []string{"+553132345678"}) {
				t.Fatalf("lookup candidates = %v", numbers)
			}
			return nil, want
		})
	if !errors.Is(err, want) {
		t.Fatalf("lookup error = %v", err)
	}
}
